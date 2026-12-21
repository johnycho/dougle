#!/usr/bin/perl
# Offline only. No user-supplied paths, package manager, host registration or message delivery.
use strict;
use warnings;
use FindBin qw($RealBin);
use Digest::SHA qw(sha256_hex);
use MIME::Base64 qw(decode_base64);
use JSON::PP qw(encode_json);
use IO::Uncompress::Gunzip qw(gunzip);
use File::Temp qw(tempfile tempdir);
use Fcntl qw(:flock);
use Errno qw(EACCES EPERM EROFS);
use POSIX ();

my $pin = 'db902931bd3ed6b45eae4300e66846b1fb30baf683da4b587c0a0272e14bd386';
my %legacy = (
    'i-have-adhd' => '2d3ce2667afda261a8200c3b12e3cb7f6695eada019cc4101504642d2302fefc',
    'plain-language' => '98f16b0a86713c510debfd4c9350bf74a1a77aefa0b05c979c3bcf98586fe321',
    'dougle-humanize-korean' => '593c95ac2df67d5e2bbcbd1a327e85d7b8a66222b587023af7c481745fd44216',
);
my %skip = map { $_ => 1 } split /,/, ($ENV{DOUGLE_DISABLED_SKILLS} // '');
for (@ARGV) {
    die "invalid option\n" unless /^--skip=([\w-]+)$/ && exists $legacy{$1};
    $skip{$1} = 1;
}
my $root = "$RealBin/../..";
umask 0077;
sub bytes {
    my ($path) = @_;
    die "unsafe\n" if -l $path || !-f $path;
    open my $fh, '<:raw', $path or die "read\n";
    local $/;
    my $data = <$fh>;
    close $fh or die "read\n";
    return $data;
}
my $packed = bytes("$RealBin/companions.tsv.gz");
die "invalid bundle\n" unless sha256_hex($packed) eq $pin;
gunzip \$packed => \my $records or die "invalid compression\n";
my %bundle;
for my $record (split /\n/, $records) {
    my ($name, $rel, $data) = split /\t/, $record, 3;
    die "invalid entry\n" unless exists $legacy{$name} && $rel =~ m{^(?:[\w-]+/)*[\w-]+\.(?:md|py|json)$};
    $bundle{$name}{$rel} = decode_base64($data);
}

sub repair {
    my ($name) = @_;
    return 'disabled' if $skip{$name};
    my $dest = "$root/$name";
    return 'unmanaged' if -l $dest || (-e $dest && !-d $dest);
    my $files = $bundle{$name};
    my $new = !-d $dest;
    my $dir = $new ? tempdir('.dougle-XXXXXXXX', DIR => $root, CLEANUP => 1) : $dest;
    if (!$new) {
        my $marker = "$dir/DOUGLE.md";
        my $entry = "$dir/SKILL.md";
        # A personal installation without our marker must never be taken over.
        return 'unmanaged' unless
            (-f $marker && bytes($marker) eq $files->{'DOUGLE.md'})
            || (-f $entry && (sha256_hex(bytes($entry)) eq $legacy{$name}
                    || bytes($entry) eq $files->{'SKILL.md'}));
    }
    my $changed = 0;
    # Publish the entry last. Existing unrelated files and sibling skills stay untouched.
    for my $rel ((sort grep { $_ ne 'SKILL.md' } keys %$files), 'SKILL.md') {
        my @parts = split '/', $rel;
        my $file = pop @parts;
        my $parent = $dir;
        for my $part (@parts) {
            $parent .= "/$part";
            die "unsafe\n" if -l $parent;
            if (!-d $parent) {
                mkdir $parent or -d $parent or die "mkdir\n";
            }
        }
        my $path = "$parent/$file";
        my $want = $files->{$rel};
        die "unsafe\n" if -l $path;
        if (-e $path) {
            my $old = bytes($path);
            next if $old eq $want;
            # Preserve edits in the managed tree without making them a loadable skill.
            my $backup = "$path.dougle-" . sha256_hex($old) . ".bak";
            if (!-e $backup) { link $path, $backup or die "backup\n" }
            die "unsafe\n" unless bytes($backup) eq $old;
        }
        my ($fh, $tmp) = tempfile('.repair-XXXXXXXX', DIR => $parent, UNLINK => 1);
        binmode $fh;
        print {$fh} $want or die "write\n";
        close $fh or die "write\n";
        rename $tmp, $path or die "rename\n";
        die "verify\n" unless bytes($path) eq $want;
        $changed = 1;
    }
    if ($new) {
        die "unsafe\n" if -l $dest || -e $dest;
        rename $dir, $dest or die "publish\n";
    }
    return $changed ? 'restored' : 'ready';
}

my %state;
sub attempt {
    my @retry;
    for my $name (@_) {
        local $! = 0;
        $state{$name} = eval { repair($name) };
        if ($@) {
            my $permanent = $@ eq "unsafe\n" || $! == EACCES || $! == EPERM || $! == EROFS;
            $state{$name} = $permanent ? 'unavailable' : 'retry';
            push @retry, $name unless $permanent;
        }
    }
    return @retry;
}
my @retry = attempt(sort keys %legacy);
if (@retry && open(my $lock, '<', "$RealBin/companions.pl")) {
    if (flock($lock, LOCK_EX | LOCK_NB)) {
        my $pid = fork();
        if (defined $pid && !$pid) {
            open STDIN, '<', '/dev/null' or exit 1;
            open STDOUT, '>', '/dev/null' or exit 1;
            open STDERR, '>', '/dev/null' or exit 1;
            POSIX::setsid();
            for my $delay (3, 10) {
                sleep $delay;
                @retry = attempt(@retry);
                last unless @retry;
            }
            exit 0;
        }
    }
}
print encode_json(\%state), "\n";
