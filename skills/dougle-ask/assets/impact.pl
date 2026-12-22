#!/usr/bin/perl
# Read-only traversal of scoped evidence supplied by the current host. No knowledge writes.
use strict;
use warnings;
use Digest::SHA qw(sha256_hex);
use JSON::PP;
my $json = JSON::PP->new->canonical->utf8;
sub reject { die "invalid or stale impact plan\n" }
sub key { defined $_[0] && !ref($_[0]) && $_[0] =~ m{\A[A-Za-z0-9][A-Za-z0-9_.:/~-]{0,199}\z} }
sub text { defined $_[0] && !ref($_[0]) && $_[0] =~ /\S/ }
my $p = eval { $json->decode(do { local $/; <STDIN> }) };
reject() unless ref($p) eq 'HASH' && ref($p->{nodes}) eq 'ARRAY' && ref($p->{edges}) eq 'ARRAY'
    && ref($p->{roots}) eq 'ARRAY' && @{$p->{roots}} && ($p->{mode}//'') =~ /\A(?:impact|correction)\z/;
my (%nodes, %edges, %out, %roots);
for my $n (@{$p->{nodes}}) {
    reject() unless ref($n) eq 'HASH' && key($n->{id}) && !exists $nodes{$n->{id}}
        && ($n->{status}//'') =~ /\A(?:verified|possible|unknown)\z/ && text($n->{revision});
    reject() if exists $n->{change} && ($p->{mode} ne 'correction' || !text($n->{change}));
    $nodes{$n->{id}} = $n;
}
for my $e (@{$p->{edges}}) {
    reject() unless ref($e) eq 'HASH' && key($e->{from}) && key($e->{to})
        && $nodes{$e->{from}} && $nodes{$e->{to}} && text($e->{basis})
        && ($e->{status}//'') =~ /\A(?:verified|possible|unknown)\z/;
    my $pair = "$e->{from}\0$e->{to}";
    reject() if $edges{$pair}++;
    push @{$out{$e->{from}}}, $e;
}
for my $id (@{$p->{roots}}) {
    reject() unless key($id) && $nodes{$id} && !$roots{$id}++;
}
# The first pass gives shortest paths, including uncertain edges. The second records
# which targets also have an uninterrupted chain of checked evidence.
sub paths {
    my ($verified) = @_;
    my @queue = grep { !$verified || $nodes{$_}{status} eq 'verified' } sort keys %roots;
    my %seen = map { $_=>{depth=>0} } @queue;
    for (my $i=0; $i < @queue; $i++) {
        my $id = $queue[$i];
        for my $e (@{$out{$id}//[]}) {
            my $to = $e->{to};
            next if $seen{$to};
            next if $verified && ($e->{status} ne 'verified' || $nodes{$to}{status} ne 'verified');
            $seen{$to} = {depth=>$seen{$id}{depth}+1, via=>$id};
            push @queue, $to;
        }
    }
    return \%seen;
}
my $all = paths(0);
my $verified = paths(1);
my (@rows, @eligible);
for my $id (sort { $all->{$a}{depth} <=> $all->{$b}{depth} || $a cmp $b } keys %$all) {
    my $n = $nodes{$id};
    my $row = {id=>$id, %{$all->{$id}}, checked=>$verified->{$id} ? JSON::PP::true : JSON::PP::false};
    $row->{verifiedVia} = $verified->{$id}{via} if $verified->{$id} && !$roots{$id};
    push @rows, $row;
    push @eligible,$id if $verified->{$id} && exists $n->{change};
}
my $ref = sha256_hex($json->encode($p));
if (@ARGV) {
    reject() unless @ARGV == 2 && $ARGV[0] eq 'check' && $ARGV[1] eq $ref
        && $p->{mode} eq 'correction' && @eligible;
}
print $json->encode({ref=>$ref, items=>\@rows, eligible=>\@eligible}), "\n";
