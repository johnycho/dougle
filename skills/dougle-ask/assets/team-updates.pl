#!/usr/bin/perl
# Interactive, read-only comparison. Only known bindings, commit IDs and aggregate counts leave this helper.
use strict;
use warnings;
use Digest::SHA qw(sha256_hex);
use JSON::PP;
use MIME::Base64 qw(decode_base64);
use Time::HiRes qw(time alarm);
my $json = JSON::PP->new->utf8->canonical;
my ($ref, $latest) = @ARGV;
die "usage: team-updates.pl [ref commit]\n" unless !@ARGV || (@ARGV == 2 &&
    $ref =~ /\A[a-f0-9]{64}\z/ && $latest =~ /\A[a-f0-9]{40}\z/);
my $end = time + ($ref ? 14 : 5);
my $home = $ENV{HOME} // die "missing home\n";
my $store = $ENV{DOUGLE_TEAM_STORE} // "$home/.dougle";
my $root = "$store/sharing";
$ENV{GH_PROMPT_DISABLED} = 1;
$ENV{GH_NO_UPDATE_NOTIFIER} = 1;
$ENV{GH_PAGER} = 'cat';
sub get {
    my ($path) = @_;
    my $left = $end - time;
    die if $left <= 0;
    my $pid = open my $pipe, '-|';
    die unless defined $pid;
    if (!$pid) {
        open STDERR, '>', '/dev/null' or exit 1;
        open STDIN, '<', '/dev/null' or exit 1;
        exec 'gh', 'api', '--hostname', 'github.com', '--method', 'GET', $path;
        exit 1;
    }
    my $data = '';
    my $ok = eval {
        local $SIG{ALRM} = sub { die "timeout\n" };
        alarm($left);
        while (my $n = read($pipe, my $buf, 65536)) {
            $data .= $buf;
            die if length($data) > 4_000_000;
        }
        close($pipe) or die;
        1;
    };
    alarm(0);
    if (!$ok) {
        if (defined fileno($pipe)) { kill 'KILL', $pid; close $pipe }
        die;
    }
    return $json->decode($data);
}
sub bindings {
    return if -l $store || -l $root;
    opendir my $dir, $root or return;
    my %seen;
    for my $name (sort readdir $dir) {
        my $p = "$root/$name/binding.md";
        next if $name =~ /^\./ || -l "$root/$name" || -l $p || !-f $p || -s $p > 200_000;
        open my $fh, '<:raw', $p or next;
        my %f;
        while (<$fh>) {
            $f{lc $1} = $2 if /^[ \t*-]*([A-Za-z -]+):[ \t]*(.+?)[ \t\r]*$/;
        }
        close $fh;
        next if ($f{state}//'') =~ /^removed\b/i;
        next if $f{'pending operation'} && $f{'pending operation'} !~ /^none\b/i;
        my ($owner,$repo) = ($f{repository}//'') =~ m{\A(?:https?://)?github\.com/([A-Za-z0-9-]{1,39})/([A-Za-z0-9._-]{1,100}?)(?:\.git)?/?(?:\s+\(.*\))?\z};
        my ($project) = ($f{'package path'}//'') =~ m{\Aknowledge/([A-Za-z0-9][A-Za-z0-9._-]{0,127})/?\z};
        my ($merged) = ($f{'last fully merged commit'}//'') =~ /^([a-f0-9]{7,40})\b/;
        my $branch = $f{branch} // '';
        next unless defined $owner && $repo !~ /^\.{1,2}$/ && defined $project && defined $merged
            && ($f{'project-id'}//$project) eq $project
            && $branch =~ m{\A[A-Za-z0-9_][A-Za-z0-9_./-]{0,199}\z} && $branch !~ /\.\./;
        my $id = sha256_hex(join("\0", lc "$owner/$repo", $branch, $project, $merged));
        $seen{$id} = {ref=>$id, repository=>"github.com/$owner/$repo", branch=>$branch, project=>$project, merged=>$merged};
    }
    return map { $seen{$_} } sort keys %seen;
}
sub snapshot {
    my ($base,$project,$sha) = @_;
    my $file = get("$base/contents/knowledge/$project/publication.md?ref=$sha");
    die unless ($file->{encoding}//'') eq 'base64';
    my ($raw) = decode_base64($file->{content}) =~ /\A# Dougle publication\n\n```json\n(.+)\n```\n\z/s;
    my $s = $json->decode($raw);
    die unless $s->{format} eq 'dougle-publication/v1' && $s->{project} eq $project && ref($s->{claims}) eq 'ARRAY';
    my (%claims,%removed);
    for my $c (@{$s->{claims}}) {
        die if !defined $c->{id} || exists $claims{$c->{id}} || !defined $c->{status};
        $claims{$c->{id}} = $c;
    }
    for my $r (@{$s->{removed}//[]}) {
        next unless $r->{kind} eq 'claim';
        die if !defined $r->{id} || exists $claims{$r->{id}};
        $removed{$r->{id}} = 1;
    }
    return (\%claims,\%removed);
}
sub compare {
    my ($b) = @_;
    my ($repo,$branch,$project,$merged) = @$b{qw(repository branch project merged)};
    $repo =~ s{^github.com/}{};
    $branch =~ s{/}{%2F}g;
    my $base = "repos/$repo";
    my $head = get("$base/commits?sha=$branch&path=knowledge/$project&per_page=1")->[0]{sha};
    return unless defined $head && $head =~ /\A[0-9a-f]{40}\z/ && index($head,$merged) != 0;
    return if defined $latest && $head ne $latest;
    my $diff = get("$base/compare/$merged...$head?per_page=1");
    return unless ($diff->{status}//'') =~ /\A(?:ahead|diverged)\z/;
    return {%$b, latest=>$head} unless $ref;
    my ($before) = snapshot($base,$project,$merged);
    my ($after,$removed) = snapshot($base,$project,$head);
    my %n = (added=>0,changed=>0,removed=>0,conflicts=>0);
    for my $id (keys %$after) {
        next if exists $before->{$id} && $json->encode($before->{$id}) eq $json->encode($after->{$id});
        $n{exists $before->{$id} ? 'changed' : 'added'}++;
        $n{conflicts}++ if $after->{$id}{status} eq 'unresolved';
    }
    $n{removed} = scalar grep { exists $before->{$_} } keys %$removed;
    return \%n;
}
my @found;
for my $b (bindings()) {
    next if $ref && $b->{ref} ne $ref;
    last if time >= $end;
    my $result = eval { compare($b) };
    push @found, $result if $result;
}
print $json->encode($ref ? $found[0] : \@found), "\n";
