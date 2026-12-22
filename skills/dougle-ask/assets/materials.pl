#!/usr/bin/perl
# Private, reviewed summaries only. Never accept a transcript or a destination on argv.
use strict;
use warnings;
use utf8;
use Digest::SHA qw(sha256_hex);
use JSON::PP;
use File::Temp qw(tempfile);
use Fcntl qw(:flock);

umask 0077;
my $json = JSON::PP->new->canonical->utf8;
my $command = shift // '';
my $root = "$ENV{HOME}/.dougle";
# The read-only GUI can be pointed at an isolated store.
$root = shift if $command eq 'list' && @ARGV == 1;
my $dir = "$root/questions";
my $source = qr/(?:[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}~)?S[0-9][a-zA-Z0-9.-]{0,63}/;
sub reject { die "Invalid or stale question record\n" }
sub safe {
    my ($text, $limit) = @_;
    reject() if !defined($text) || ref($text) || length($text) > $limit || $text !~ /\S/;
    reject() if $text =~ m{[\p{Cc}\p{Cf}]|://|[/\\](?:Users|home|private|tmp)[/\\]|\S+\@\S+|<[\@#!]|(?:\d[ .-]?){10,}|(?:gh[pousr]_|github_pat_|xox[baprs]-|AKIA|sk-)[\w-]{6,}|BEGIN\s+.*PRIVATE|(?:token|password|secret|bearer|api[_ -]?key|비밀번호)\s*[:= ]\s*\S+}i;
}
sub normalize {
    my $v = lc shift;
    $v =~ s/\s+/ /g;
    $v =~ s/^ | $//g;
    return $v;
}
sub prefix { return 'C9' . substr(sha256_hex($json->encode(normalize(shift))), 0, 12) }
sub checked {
    my ($row) = @_;
    reject() unless ref($row) eq 'HASH' && JSON::PP::is_bool($row->{reviewed}) && $row->{reviewed};
    my %fields = map { $_ => 1 } qw(scope intent case question answer claims sources reviewed);
    reject() if grep { !$fields{$_} } keys %$row;
    safe($row->{$_}, 100) for qw(scope intent case);
    safe($row->{question}, 300);
    safe($row->{answer}, 3000);
    for my $field (qw(sources claims)) {
        my $ids = $row->{$field};
        reject() unless ref($ids) eq 'ARRAY' && @$ids && @$ids <= 200;
        for (@$ids) {
            reject() if ref || !defined;
            if ($field eq 'sources') {
                reject() unless /\A$source\z/;
                my ($workspace, $id) = /~/ ? split(/~/) : ('', $_);
                my $base = length($workspace) ? "$root/workspaces/$workspace" : $root;
                my $file = "$base/sources/$id.md";
                reject() if -l "$root/workspaces" && length($workspace);
                reject() if -l $base || -l "$base/sources" || -l $file || !-f $file;
                open my $note, '<', $file or reject();
                while (my $line = <$note>) { reject() if $line =~ /^(?:[-*]\s*)?(?:state|status):\s*(?:disconnected|deleted|removed)\b/i }
            } else {
                reject() unless /\A($source)\/C[0-9][A-Za-z0-9.-]{0,90}\z/;
                my $origin = $1;
                reject() unless grep { $_ eq $origin } @{$row->{sources}};
            }
        }
    }
    my @key = map { normalize($_) } @$row{qw(scope intent case)};
    return prefix($row->{scope}) . substr(sha256_hex($json->encode(\@key)), 0, 20);
}
sub read_row {
    my ($id) = @_;
    my $path = "$dir/$id.json";
    reject() unless $id =~ /\AC9[a-f0-9]{32}\z/ && !-l $path && -f $path && -s $path <= 200000;
    open my $fh, '<:raw', $path or reject();
    my $bytes = do { local $/; <$fh> };
    my $row = $json->decode($bytes);
    reject() unless ref($row) eq 'HASH';
    my $updated = delete $row->{updated};
    reject() unless ($updated // '') =~ /\A\d{1,12}\z/ && checked($row) eq $id;
    return { %$row, updated => 0 + $updated, id => "questions/$id", ref => "$id\@".sha256_hex($bytes) };
}
reject() if -l $root || -l $dir;
if ($command eq 'record' && !@ARGV) {
    my $row = eval { $json->decode(do { local $/; <STDIN> }) };
    my $id = checked($row);
    mkdir $dir, 0700 unless -d $dir;
    open my $lock, '<', $dir or reject();
    flock($lock, LOCK_EX) or reject();
    my $path = "$dir/$id.json";
    reject() if -l $path;
    if (-e $path) {
        my $old = read_row($id);
        # Re-read the consolidated answer before revising it. Concurrent corrections must not be lost.
        reject() unless ($ENV{DOUGLE_PREVIOUS} // '') eq $old->{ref};
        for my $field (qw(sources claims)) {
            my %ids = map { $_ => 1 } (@{$old->{$field}}, @{$row->{$field}});
            $row->{$field} = [sort keys %ids];
        }
        checked($row);
    } elsif ($ENV{DOUGLE_PREVIOUS}) { reject() }
    $row->{updated} = time;
    my ($fh, $tmp) = tempfile('review-XXXXXXXX', DIR => $dir, UNLINK => 1);
    print $fh $json->encode($row) or reject();
    close $fh or reject();
    rename $tmp, $path or reject();
    print $json->encode(read_row($id));
} elsif (($command eq 'list' || $command eq 'lookup') && !@ARGV) {
    my $scope;
    if ($command eq 'lookup') {
        $scope = eval { $json->decode(do { local $/; <STDIN> }) };
        safe($scope, 100);
    }
    my $prefix = defined $scope ? prefix($scope) : 'C9';
    my @rows;
    if (-d $dir) {
        opendir my $dh, $dir or reject();
        while (my $file = readdir $dh) {
            next unless index($file, $prefix) == 0;
            next unless $file =~ /\A(C9[a-f0-9]{32})\.json\z/;
            my $row = eval { read_row($1) };
            next unless $row;
            if (defined $scope) {
                next unless normalize($row->{scope}) eq normalize($scope);
                delete @$row{qw(answer sources claims reviewed updated)};
            }
            push @rows, $row;
        }
    }
    print $json->encode([sort { ($b->{updated}//0) <=> ($a->{updated}//0) || $a->{id} cmp $b->{id} } @rows]);
} elsif ($command eq 'select' && @ARGV) {
    my @rows;
    my %seen;
    for my $ref (@ARGV) {
        reject() if $seen{$ref}++ || $ref !~ /\AC9[a-f0-9]{32}\@[0-9a-f]{64}\z/;
        my ($id) = split /\@/, $ref;
        my $row = read_row($id);
        reject() unless $row->{ref} eq $ref;
        push @rows, $row;
    }
    print $json->encode(\@rows);
} else { reject() }
