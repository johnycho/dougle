#!/usr/bin/perl
# Local-only approved export wording. The cache is never a publication or scan receipt.
use strict;
use warnings;
use Digest::SHA qw(sha256_hex);
use File::Temp qw(tempdir tempfile);
use FindBin;
use JSON::PP;
use Fcntl qw(:flock);
umask 0077;
my $json = JSON::PP->new->canonical->utf8;
sub reject { die "Sharing copy unavailable or stale\n" }
my $op = shift // '';
reject() unless !@ARGV && ($op eq 'lookup' || $op eq 'approve');
my $request = eval { $json->decode(do {local $/; <STDIN>}) };
reject() unless ref($request) eq 'HASH';
my $root = "$ENV{HOME}/.dougle";
my $dir = "$root/sharing";
reject() if -l $root || -l $dir || !-d $dir;
my @target = @$request{qw(repository branch package id)};
reject() if grep { !defined || ref || !length || length > 300 || /[\s\p{Cc}]/ } @target;
reject() unless $target[0] =~ m{\A[\w-]+/[\w.-]+\z}a && $target[2] =~ m{\Aknowledge/[\w-][\w.-]*\z}a;
my $key = sha256_hex($json->encode(\@target));
my $cache = "$dir/approved-copies";
my $path = "$cache/$key.json";
reject() if -l $cache || -l $path;
my $files = $request->{inputs};
reject() unless ref($files) eq 'ARRAY' && @$files;
my @versions;
for my $file (@$files) {
    reject() unless defined $file && !ref($file) && $file =~ m{\A(?:(?:workspaces/[\w-][\w.-]*/)?(?:sources|knowledge|topics)/[\w-][\w.-]*\.md|questions/C9[a-f0-9]{32}\.json)\z};
    my $p = $root;
    for my $part (split m{/}, $file) {
        $p .= "/$part";
        reject() if -l $p;
    }
    reject() unless -f $p;
    open my $fh, '<:raw', $p or reject();
    push @versions, [$file, Digest::SHA->new(256)->addfile($fh)->hexdigest];
}
my $fingerprint = sha256_hex($json->encode([$key, \@versions, 'share-copy/v1']));
my $result = { fingerprint => $fingerprint };
sub check_text {
    my ($text) = @_;
    reject() if !defined $text || ref $text || $text !~ /\S/ || length($text) > 4000;
    my $tmp = tempdir(CLEANUP => 1);
    open my $fh, '>:encoding(UTF-8)', "$tmp/copy.md" or reject();
    print $fh $text or reject();
    close $fh or reject();
    open my $scan, '-|', '/bin/sh', "$FindBin::Bin/check-sensitive.sh", $tmp or reject();
    my $r = eval { $json->decode(do {local $/; <$scan>}) };
    close $scan or reject();
    reject() unless ref($r) eq 'HASH' && $r->{status} eq 'PASS' && $r->{filesChecked} == 1 && $r->{packageDigest};
}
if ($op eq 'approve') {
    reject() unless ($request->{fingerprint}//'') eq $fingerprint && JSON::PP::is_bool($request->{approved})
        && $request->{approved};
    check_text($request->{proposed});
    $result->{proposed} = $request->{proposed};
    mkdir $cache, 0700 unless -d $cache;
    reject() unless -d $cache && !-l $cache;
    open my $lock, '<', $cache or reject();
    flock($lock, LOCK_EX) or reject();
    my ($fh, $tmp) = tempfile('approved-XXXXXXXX', DIR => $cache, UNLINK => 1);
    print $fh $json->encode($result) or reject();
    close $fh or reject();
    rename $tmp, $path or reject();
} elsif (-f $path) {
    open my $fh, '<:raw', $path or reject();
    my $saved = eval { $json->decode(do {local $/; <$fh>}) };
    if (ref($saved) eq 'HASH' && ($saved->{fingerprint}//'') eq $fingerprint) {
        check_text($saved->{proposed});
        $result->{proposed} = $saved->{proposed};
    }
}
print $json->encode($result);
