#!/usr/bin/env perl
# Single entry point for CLI and GUI. Never send files reopened after inspection.
use strict;
use warnings;
use FindBin;
use lib $FindBin::Bin;
use File::Find;
use File::Temp qw(tempdir);
use File::Path qw(make_path);
use File::Basename qw(dirname);
use Digest::SHA qw(sha256_hex);
use JSON::PP;
use PublicationScope;
use PublicationTransport;

my $json=JSON::PP->new->canonical->utf8;
sub fail { die "publication: $_[0]\n" }
sub read_bytes {
    my ($file)=@_;
    fail('invalid_file') unless -f $file && !-l $file;
    open my $fh,'<:raw',$file or fail('read');
    local $/; return scalar <$fh>;
}
sub save {
    my ($file,$data)=@_;
    make_path(dirname($file));
    open my $fh,'>:raw',$file or fail('write');
    print $fh $data or fail('write');
    close $fh or fail('write');
}
sub checked {
    local $ENV{PATH}='/usr/bin:/bin';
    local $ENV{HOME}=$ENV{DOUGLE_CHECK_HOME}//$ENV{HOME};
    open my $pipe,'-|',@_ or fail('check_unavailable');
    local $/; my $data=<$pipe>;
    close $pipe or fail('check_failed');
    return $data;
}
sub snapshot {
    my ($dir,$stage)=@_;
    fail('invalid_stage') unless -d $dir && !-l $dir;
    my %files;
    find({no_chdir=>1,wanted=>sub {
        my $p=$File::Find::name;
        fail('unsafe_entry') if -l $p;
        return if -d $p;
        my $name=substr($p,length($dir)+1);
        PublicationTransport::safe_path($name);
        $files{$name}=read_bytes($p);
        save("$stage/$name",$files{$name}) if defined $stage;
    }},$dir);
    fail('missing_manifest') unless exists $files{'manifest.md'};
    return \%files;
}
sub main {
    my ($mode,$path)=@ARGV;
    if ($mode eq '--fingerprints') {
        return PublicationScope::fingerprints($json->decode(read_bytes($path)));
    }
    fail('usage') unless $mode eq '--check' || $mode eq '--send';
    my $request=$json->decode(do { local $/; <STDIN> });
    my ($scope,$spec)=@$request{qw(scope spec)};
    my $preflight=$scope->{preflight};
    fail('preflight_only') if exists $scope->{preflight}
        && ($mode ne '--check' || !JSON::PP::is_bool($preflight) || !$preflight);
    my $folder=$spec->{directory};
    fail('unreviewed') unless JSON::PP::is_bool($spec->{reviewed}) && $spec->{reviewed};
    fail('folder') unless $folder =~ m{\A/} && -d $folder && !-l $folder;
    fail('selection') unless ref $scope->{add} eq 'ARRAY' && ref $scope->{remove} eq 'ARRAY';
    my $parent=PublicationTransport::sha($spec->{parent});
    my $expected=$scope->{remote_commit}//'';
    fail('head') unless $expected eq $parent;
    fail('create') if !!$spec->{create} != !!$scope->{create} || ($spec->{create} && $scope->{retry});
    my $temp=tempdir('dougle-publish-XXXXXXXX',TMPDIR=>1,CLEANUP=>1);
    my $stage="$temp/stage";
    my $files=snapshot("$folder/stage",$stage);
    my (@snap,@args);
    for my $name (qw(B L R F)) {
        my $data=read_bytes("$folder/$name.json");
        save("$temp/$name.json",$data);
        push @args,"$temp/$name.json";
        push @snap,$json->decode($data);
    }
    push @args,$stage;
    my (undef,$l,$r,$f)=@snap;
    fail('package') unless $scope->{package} =~ m{\Aknowledge/[A-Za-z0-9_-][A-Za-z0-9_.-]*\z}
        && $scope->{package} eq "knowledge/$f->{project}";
    my @resolve=sort map { $_->{id} } grep { ($_->{change}//'') eq 'resolution' } @{$scope->{add}};
    if (@resolve) {
        my ($filename,$entries,$flag)=$preflight
            ? ('proposal.json','proposed','--propose') : ('approval.json','approved','--resolve');
        my $data=read_bytes("$folder/$filename");
        my @ids=sort map { $_->{id} } @{$json->decode($data)->{$entries}};
        fail('approval') unless PublicationScope::equal(\@ids,\@resolve);
        save("$temp/$filename",$data);
        push @args,$flag,"$temp/$filename";
    }
    if (@{$scope->{remove}}) {
        save("$temp/remove.json",$json->encode({%$scope,only=>@{$scope->{add}}?0:1}));
        push @args,'--removals',"$temp/remove.json";
    }
    my $refs=$scope->{questions};
    if (defined $refs) {
        fail('questions') unless ref($refs) eq 'ARRAY' && (@$refs || !@{$scope->{add}});
        push @args,'--questions',@$refs if @$refs;
    }
    my $ledger=checked($^X,"$FindBin::Bin/check-publication.pl",@args);
    fail('ledger') unless $ledger eq ($files->{'publication-ledger.md'}//'');
    my $allowed=PublicationScope::check($scope,$l,$r,$f);
    # Offline checks use only the pinned package, never B or the staged copy.
    # The transport independently reads and verifies the actual parent before writing.
    if ($mode eq '--check') {
        my $dir="$folder/remote";
        my $present=-e $dir || -l $dir;
        fail('remote_snapshot_missing') if !$present && keys %{$r->{files}};
        my $old=$present ? snapshot($dir,undef) : {};
        PublicationScope::verify_remote($r,$f,$old,$files,$allowed);
    } elsif (!keys %{$r->{files}}) {
        PublicationScope::verify_remote($r,$f,{},$files,$allowed);
    }
    my $scan=$json->decode(checked('/bin/sh',"$FindBin::Bin/check-sensitive.sh",$stage));
    my $digest=sha256_hex(join('',map { "$_\t".sha256_hex($files->{$_})."\n" } sort keys %$files));
    fail('digest') unless $scan->{status} eq 'PASS' && $scan->{filesChecked} == keys %$files
        && $digest eq $scan->{packageDigest} && $digest eq $spec->{packageDigest};
    return {status=>'checked',paths=>[sort keys %$files]} if $mode eq '--check';
    fail('transport') unless ($scope->{transport}//'') =~ /\A(?:git|gh)\z/;
    mkdir "$temp/git" or fail('workdir');
    return PublicationTransport::send($scope,$spec,$r,$f,$files,$allowed,"$temp/git");
}
umask 0077;
my $result=eval { main() };
if ($@) {
    my ($code)=$@ =~ /\Apublication(?:_scope|_transport)?: ([a-z_]+)\n\z/;
    my $item=$PublicationScope::failed_item;
    print STDERR "publication_item: $item\n" if $ARGV[0] eq '--check' && defined $item
        && $item =~ m{\A[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}/C[0-9]{1,12}\z};
    fail($code//'invalid_input');
}
print $json->encode($result),"\n";
