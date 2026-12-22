#!/usr/bin/perl
# Read-only inventory and integrity checks. Only the host can merge knowledge.
use strict;
use warnings;
use JSON::PP;
use Digest::SHA qw(sha256_hex);
use File::Find;
use Encode qw(decode encode FB_CROAK LEAVE_SRC);
my $json = JSON::PP->new->canonical->utf8;
my $store = $ENV{DOUGLE_RECOVERY_STORE} // "$ENV{HOME}/.dougle";
my $root = "$store/recovery";
my ($op,$arg) = @ARGV;
my $id = qr/[A-Za-z0-9][A-Za-z0-9_.-]{0,127}/;
sub reject { die "invalid or stale recovery\n" }
reject() if -l $store || -l $root;
sub inventory {
    my ($dir) = @_;
    my $base = "$dir/before";
    reject() unless -d $base && !-l $base && !-l $dir;
    my %files;
    local $SIG{__WARN__} = sub { reject() };
    find({no_chdir=>1, wanted=>sub {
        my $path = $File::Find::name;
        reject() if -l $path;
        return if -d $path;
        reject() unless -f $path;
        my $rel = decode('UTF-8', substr($path,length($base)+1),FB_CROAK | LEAVE_SRC);
        reject() if $rel =~ /[\x00-\x1f\\]/ || $rel =~ m{\Arecovery/};
        open my $fh, '<:raw', $path or reject();
        $files{$rel} = Digest::SHA->new(256)->addfile($fh)->hexdigest;
        close $fh or reject();
    }}, $base);
    reject() unless keys %files;
    return \%files;
}
sub record {
    my ($key) = @_;
    my $dir = "$root/$key";
    my $path = "$dir/record.json";
    reject() if -l $dir || -l "$dir/before" || !-d "$dir/before" || -l $path || !-f $path || -s $path > 8_000_000;
    open my $fh, '<:raw', $path or reject();
    my $raw = do { local $/; <$fh> };
    my $r = $json->decode($raw);
    reject() unless ($r->{format}//'') eq 'dougle-recovery/v1' && ($r->{state}//'') eq 'ready'
        && ($r->{kind}//'') =~ /\A(?:source|package|fetch)\z/
        && ($r->{deleted_at}//'') =~ /\A\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\z/
        && !ref($r->{title}) && ($r->{title}//'') =~ /\A[^\p{C}]{1,100}\z/ && $r->{title} =~ /\S/
        && ref($r->{targets}) eq 'ARRAY' && @{$r->{targets}} && !(grep { ref || !defined || !length } @{$r->{targets}})
        && ref($r->{files}) eq 'HASH' && keys %{$r->{files}};
    for my $rel (keys %{$r->{files}}) {
        my $p = "$dir/before";
        reject() if $rel =~ /[\x00-\x1f\\]/ || $rel =~ m{\Arecovery/};
        for my $part (split m{/}, $rel, -1) {
            reject() if $part eq '' || $part eq '.' || $part eq '..';
            $p .= '/' . encode('UTF-8',$part);
            reject() if -l $p;
        }
        reject() unless -f $p && $r->{files}{$rel} =~ /\A[a-f0-9]{64}\z/;
    }
    return ({ref=>sha256_hex("$key\0".$raw),title=>$r->{title},kind=>$r->{kind},at=>$r->{deleted_at},
             count=>scalar @{$r->{targets}}}, $r->{files});
}
if (@ARGV == 2 && $op eq 'inventory' && $arg =~ /\A$id\z/) {
    print $json->encode(inventory("$root/$arg")), "\n";
    exit;
}
reject() unless (@ARGV == 1 && $op eq 'list') || (@ARGV == 2 && $op eq 'verify' && $arg =~ /\A[a-f0-9]{64}\z/);
my @rows;
if (-d $root) {
    opendir my $dir, $root or reject();
    while (my $key = readdir $dir) {
        next unless $key =~ /\A$id\z/;
        my ($row,$files) = eval { record($key) };
        next unless $row;
        if ($op eq 'list') { push @rows,$row; next }
        next unless $arg eq $row->{ref};
        reject() unless $json->encode(inventory("$root/$key")) eq $json->encode($files);
        print $json->encode({id=>$key,ref=>$arg}), "\n";
        exit;
    }
}
reject() unless $op eq 'list';
print $json->encode([sort { $b->{at} cmp $a->{at} } @rows]), "\n";
