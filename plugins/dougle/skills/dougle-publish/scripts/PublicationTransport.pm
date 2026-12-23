package PublicationTransport;
use strict;
use warnings;
use JSON::PP;
use Digest::SHA qw(sha1_hex);
use File::Temp qw(tempfile);
use MIME::Base64 qw(encode_base64 decode_base64);
use PublicationScope;

my $json=JSON::PP->new->utf8->canonical;
sub fail { die "publication_transport: $_[0]\n" }
sub sha { my ($s)=@_; fail('invalid_sha') unless ($s//'') =~ /\A[a-f0-9]{40}\z/; return $s }
sub blob { sha1_hex('blob '.length($_[0])."\0".$_[0]) }
sub safe_path {
    my ($p)=@_;
    fail('unsafe_path') unless $p =~ m{\A(?:[A-Za-z0-9_~-][A-Za-z0-9_~.-]*/)*[A-Za-z0-9_~-][A-Za-z0-9_~.-]*\.md\z};
}

# No shell, checkout, remote scripts or credentials in command arguments.
sub run {
    my ($input,@args)=@_;
    my ($in)=tempfile(UNLINK=>1);
    print $in $input or fail('input');
    seek $in,0,0 or fail('input');
    my $pid=open(my $out,'-|');
    fail('spawn') unless defined $pid;
    if (!$pid) {
        open STDIN,'<&',$in or exit 1;
        open STDERR,'>','/dev/null' or exit 1;
        exec {$args[0]} @args or exit 1;
    }
    local $/;
    my $bytes=<$out>;
    close $out or fail('command_failed');
    return $bytes//'';
}
sub api {
    my ($self,$method,$route,$body)=@_;
    my @args=('gh','api','--hostname','github.com','--method',$method,"repos/$self->{repository}/git/$route");
    push @args,('--input','-') if defined $body;
    return $json->decode(run(defined $body ? $json->encode($body) : '',@args));
}
sub listing {
    my ($self,$id,$recursive)=@_;
    my $data=api($self,'GET','trees/'.sha($id).($recursive?'?recursive=1':''));
    fail('incomplete_tree') unless defined $data->{truncated} && !$data->{truncated} && ref($data->{tree}) eq 'ARRAY';
    return @{$data->{tree}};
}
sub gh_snapshot {
    my ($self,$commit,$known)=@_;
    my $root=sha(api($self,'GET',"commits/$commit")->{tree}{sha});
    my $current=$root;
    for my $part (split '/',$self->{package}) {
        my ($dir)=grep { $_->{path} eq $part } listing($self,$current,0);
        return ($root,{}) unless $dir;
        fail('invalid_folder') unless $dir->{type} eq 'tree';
        $current=sha($dir->{sha});
    }
    my %out;
    for my $item (listing($self,$current,1)) {
        next if $item->{type} eq 'tree';
        fail('invalid_blob') unless $item->{type} eq 'blob' && $item->{mode} eq '100644';
        my $path=$item->{path};
        safe_path($path);
        my $id=sha($item->{sha});
        if (exists $known->{$path} && blob($known->{$path}) eq $id) {
            $out{$path}=$known->{$path};
            next;
        }
        my $data=api($self,'GET',"blobs/$id");
        fail('encoding') unless $data->{encoding} eq 'base64';
        $out{$path}=decode_base64($data->{content});
        fail('blob_mismatch') unless blob($out{$path}) eq $id;
    }
    return ($root,\%out);
}
sub gh_commit {
    my ($self,$base,$parent,$files,$old)=@_;
    my @items;
    for my $path (sort keys %$files) {
        # Base64 prevents Unicode normalization or double encoding.
        my $id=blob($files->{$path});
        if (!exists $old->{$path} || $old->{$path} ne $files->{$path}) {
            my $sent=api($self,'POST','blobs',{encoding=>'base64',content=>encode_base64($files->{$path},'')});
            fail('blob_mismatch') unless $id eq sha($sent->{sha});
        }
        push @items,{path=>$path,mode=>'100644',type=>'blob',sha=>$id};
    }
    my $package=sha(api($self,'POST','trees',{tree=>\@items})->{sha});
    my $root=sha(api($self,'POST','trees',{base_tree=>$base,tree=>[
        {path=>$self->{package},mode=>'040000',type=>'tree',sha=>$package}]})->{sha});
    return sha(api($self,'POST','commits',{message=>'Update Dougle knowledge',tree=>$root,parents=>[$parent]})->{sha});
}
sub git {
    my ($self,$input,@args)=@_;
    return run($input,'git','-C',$self->{work},'-c','core.hooksPath=/dev/null','-c','commit.gpgsign=false',
               '-c','protocol.allow=never','-c','protocol.https.allow=always',@args);
}
sub git_id {
    my $out=git(@_); chomp $out; return sha($out);
}
sub git_snapshot {
    my ($self,$parent)=@_;
    git($self,'','fetch','--no-tags','--no-recurse-submodules','--depth=1',$self->{url},$parent);
    my %files;
    my $prefix=$self->{package};
    my $rows=git($self,'','ls-tree','-rz',$parent,'--',$prefix);
    for my $line (split /\0/,$rows) {
        my ($id,$path)=$line =~ m{\A100644 blob ([0-9a-f]{40})\t\Q$prefix\E/(.+)\z}s;
        fail('invalid_blob') unless $path;
        safe_path($path);
        $files{$path}=git($self,'','cat-file','blob',$id);
        fail('blob_mismatch') unless blob($files{$path}) eq $id;
    }
    return ($parent,\%files);
}
sub git_commit {
    my ($self,$parent,$old,$new)=@_;
    git($self,'','read-tree',$parent);
    my $prefix=$self->{package};
    my $index='';
    for my $path (sort keys %$old) {
        $index.='0 '.('0'x40)."\t$prefix/$path\0" unless exists $new->{$path};
    }
    for my $path (sort keys %$new) {
        my $id=git_id($self,$new->{$path},'hash-object','-w','--stdin');
        fail('blob_mismatch') unless $id eq blob($new->{$path});
        $index.="100644 $id\t$prefix/$path\0";
    }
    git($self,$index,'update-index','-z','--index-info');
    my $tree=git_id($self,'','write-tree');
    return git_id($self,"Update Dougle knowledge\n",'commit-tree',$tree,'-p',$parent);
}
sub head {
    my ($self)=@_;
    if ($self->{git}) {
        my $out=git($self,'','ls-remote','--refs',$self->{url},$self->{ref});
        return '' unless length $out;
        my ($id,$ref)=split /\s+/,$out;
        fail('wrong_ref') unless $ref eq $self->{ref};
        return sha($id);
    }
    return sha(api($self,'GET',"ref/heads/$self->{branch}")->{object}{sha});
}
sub send {
    my ($scope,$spec,$remote,$final,$files,$allowed,$work)=@_;
    my ($repo,$branch,$pkg)=@$scope{qw(repository branch package)};
    fail('repository') unless $repo =~ m{\A[A-Za-z0-9-]+/[\w.-]+\z}a && $repo !~ m{/\.+\z};
    fail('branch') unless $branch =~ m{\A[A-Za-z0-9_-][A-Za-z0-9._/-]*\z} && $branch !~ m{\.\.|//|/\.|\.lock(?:/|$)|[./]\z};
    my $parent=sha($spec->{parent});
    my $git=($scope->{transport}//'gh') eq 'git';
    my $self={repository=>$repo,branch=>$branch,package=>$pkg,work=>$work,git=>$git,
              url=>"https://github.com/$repo.git",ref=>"refs/heads/$branch"};
    local %ENV=%ENV;
    delete @ENV{grep { /^GIT_(?:DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|CONFIG.*|EXEC_PATH)$/ } keys %ENV};
    $ENV{GH_PROMPT_DISABLED}=1;
    $ENV{GIT_TERMINAL_PROMPT}=0;
    $ENV{GIT_CONFIG_NOSYSTEM}=1;
    if ($git) {
        git($self,'','init','--bare','--template=');
        fail('redirect') unless git($self,'','ls-remote','--get-url',$self->{url}) eq "$self->{url}\n";
    }
    if (!$spec->{create}) {
        my $head=head($self);
        return {status=>'recompare',head=>$head} if $head ne $parent && $head && !$scope->{retry};
        fail('head_changed') unless $head eq $parent;
    } elsif ($git) {
        fail('branch_exists') if head($self);
    }
    my ($base,$old)=$git ? git_snapshot($self,$parent) : gh_snapshot($self,$parent,$files);
    PublicationScope::verify_remote($remote,$final,$old,$files,$allowed);
    my $same=sub {
        my ($actual)=@_;
        return keys(%$actual)==keys(%$files) && !grep { !exists $actual->{$_} || $actual->{$_} ne $files->{$_} } keys %$files;
    };
    # A regenerated ledger describes a different comparison even when there
    # is no business change. Do not create a new commit for that alone.
    return {status=>'unchanged',commit=>$parent}
        if !$spec->{create} && ($same->($old) ||
            (exists $old->{'publication.md'} && PublicationScope::equal($remote,$final)));
    my $commit=$git ? git_commit($self,$parent,$old,$files) : gh_commit($self,$base,$parent,$files,$old);
    if ($git) {
        fail('wrong_parent') unless git_id($self,'','rev-parse',"$commit^") eq $parent;
        my $diff=git($self,'','diff-tree','--no-commit-id','-r','--name-only','-z',$parent,$commit);
        fail('out_of_scope') if grep { index($_,"$pkg/") != 0 } split /\0/,$diff;
    }
    if (!$spec->{create}) {
        my $latest=head($self);
        return {status=>'recompare',head=>$latest} if $latest && $latest ne $parent && !$scope->{retry};
        fail('head_changed') unless $latest eq $parent;
    }
    my $ref=$self->{ref};
    # Even on a timeout the ref may have advanced. Never blindly issue a second write.
    eval {
        if ($git) {
            git($self,'','push','--no-verify','--no-follow-tags',$self->{url},"$commit:$ref");
        } elsif ($spec->{create}) {
            api($self,'POST','refs',{ref=>$ref,sha=>$commit});
        } else {
            api($self,'PATCH',$ref,{sha=>$commit,force=>JSON::PP::false});
        }
        1;
    };
    my $ok=eval {
        fail('unconfirmed') unless head($self) eq $commit;
        my (undef,$after)=$git ? git_snapshot($self,$commit) : gh_snapshot($self,$commit,$files);
        $same->($after);
    };
    return {status=>'unconfirmed',commit=>$commit} unless $ok;
    return {status=>'published',commit=>$commit};
}
1;
