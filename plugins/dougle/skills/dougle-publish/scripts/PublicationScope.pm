package PublicationScope;
use strict;
use warnings;
use JSON::PP;
use Digest::SHA qw(sha256_hex);
use Encode qw(encode);

my $json = JSON::PP->new->utf8->canonical->allow_nonref;
sub fail { die "publication_scope: $_[0]\n" }
sub equal { $json->encode($_[0]) eq $json->encode($_[1]) }
sub claims { return {map { $_->{id} => $_ } @{$_[0]{claims}}} }

# Pin the local contribution, not the merged package. A teammate's unrelated
# addition can then survive a rebase without expanding the user's approval.
sub fingerprints {
    my ($local) = @_;
    my %out;
    for my $c (@{$local->{claims}}) {
        fail('duplicate_id') if exists $out{$c->{id}};
        $out{$c->{id}} = sha256_hex($json->encode($c));
    }
    for my $p (keys %{$local->{files}}) {
        next unless $p =~ m{\Asources/([^/]+)\.md\z};
        fail('duplicate_id') if exists $out{$1};
        $out{$1} = $local->{files}{$p};
    }
    return \%out;
}

sub check {
    my ($scope,$local,$remote,$final) = @_;
    my ($l,$r,$f) = map { claims($_) } ($local,$remote,$final);
    my %fields=map { $_=>1 } qw(format project files claims removed);
    fail('unknown_metadata') if grep { !$fields{$_} && !equal($remote->{$_},$final->{$_}) } keys %$final;
    my (%add,%drop,%affected);
    my $digests = fingerprints($local);
    for my $item (@{$scope->{add}}) {
        my ($id,$kind) = @$item{qw(id kind)};
        fail('selection') unless length($id) && !$add{$id} && ($kind eq 'source' || $kind eq 'claim');
        fail('changed_selection') unless $digests->{$id} && $digests->{$id} eq ($item->{sha256}//'');
        $add{$id} = $item;
    }
    for my $item (@{$scope->{remove}}) {
        fail('ambiguous_selection') if $add{$item->{id}};
        $drop{$item->{kind}}{$item->{id}} = 1;
    }
    fail('empty_selection') unless keys(%add) || @{$scope->{remove}};
    for my $id (keys %add) {
        my $item = $add{$id};
        for my $need (@{$item->{requires}//[]}) {
            fail('required_item') unless $add{$need};
        }
        if ($item->{kind} eq 'claim') {
            fail('claim_missing') unless $l->{$id} && $f->{$id};
            $affected{$id}=1;
        } else {
            fail('source_missing') unless ($final->{files}{"sources/$id.md"}//'') eq $item->{sha256};
        }
    }
    for my $id (keys %$l) {
        fail('unselected_claim') unless ($add{$id}{kind}//'') eq 'claim';
        # Existing evidence may come from a teammate. A new reference must
        # come from the approved local contribution, never just from F.
        my @known=(@{$l->{$id}{evidence}}, $r->{$id} ? @{$r->{$id}{evidence}} : ());
        for my $e (@{$f->{$id}{evidence}}) {
            fail('unselected_evidence') unless grep { equal($_,$e) } @known;
        }
        for my $e (@{$l->{$id}{evidence}}) {
            my $src=$e->{source};
            my $file="sources/$src.md";
            next if ($add{$src} && $add{$src}{kind} eq 'source');
            next if $remote->{files}{$file} && $remote->{files}{$file} eq ($final->{files}{$file}//'');
            next if $r->{$id} && grep { equal($_,$e) } @{$r->{$id}{evidence}};
            fail('required_source');
        }
        if ($f->{$id}{status} eq 'unresolved' && !equal($r->{$id},$f->{$id})) {
            fail('new_conflict') unless ($add{$id}{change}//'') eq 'conflict';
        }
    }
    for my $id (keys %$r,keys %$f) {
        next if $affected{$id} || $drop{claim}{$id};
        my $old=$r->{$id} or fail('unselected_claim');
        my @left=grep { !$drop{source}{$_->{source}} } @{$old->{evidence}};
        if (@left < @{$old->{evidence}}) {
            $old={%$old,evidence=>\@left,status=>$old->{status} eq 'verified'?'needs_recheck':$old->{status}};
        }
        fail('remote_claim_changed') unless equal($old,$f->{$id});
    }
    for my $old (@{$remote->{removed}//[]}) {
        next if grep { equal($_,$old) } @{$final->{removed}//[]};
        fail('unselected_restore') unless ($add{$old->{id}}{kind}//'') eq $old->{kind};
    }
    for my $path (keys %{$remote->{files}},keys %{$final->{files}}) {
        next if ($remote->{files}{$path}//'') eq ($final->{files}{$path}//'');
        if ($path =~ m{\Asources/([^/]+)\.md\z}) {
            fail('unselected_source') unless $drop{source}{$1} || ($add{$1}{kind}//'') eq 'source';
        } elsif ($path =~ m{\Atopics/[^/]+\.md\z}) {
            fail('topic_without_claim') unless keys(%affected) || keys %{$drop{claim}//{}};
        } elsif ($path ne 'manifest.md' && $path ne 'removed.md') {
            fail('unexpected_file');
        }
    }
    return {%affected, %{$drop{claim}//{}}};
}

# Only remove byte-exact, unambiguous claim blocks. All surrounding text,
# including unrecognised legacy sections, must remain in its original file.
sub remainder {
    my ($text,$map,$allowed,$seen) = @_;
    for my $id (sort keys %$allowed) {
        next unless my $c=$map->{$id};
        my $key=encode('UTF-8',$id);
        my $value=encode('UTF-8',$c->{core}{statement});
        fail('ambiguous_topic') if $key =~ /[\r\n]/;
        my $n=($text =~ s/^(?:## \Q$key\E\r?\n\Q$value\E|- \[\Q$key\E\] \Q$value\E)\r?\n//mg);
        # Older exports used unqualified headings. Only a unique suffix
        # with the exact same statement and a matching evidence ID qualifies.
        if ($key =~ m{\A[^/]+/(C[0-9]+)\z}) {
            my $short=$1;
            my @matches=grep { m{/\Q$short\E\z} } keys %$map;
            if (@matches==1) {
                for my $e (@{$c->{evidence}}) {
                    my $src=encode('UTF-8',$e->{source});
                    $n+=($text =~ s/^\#{2,3} \Q$short\E(?: [^\r\n]*)?\r?\nStatement: \Q$value\E\r?\nEvidence: \[\Q$src\E\]\(\.\.\/sources\/\Q$src\E\.md\)[^\r\n]*\r?\n(?:Freshness: [^\r\n]*\r?\n)?(?=\r?\n|\#|\z)//mg);
                }
            }
        }
        $seen->{$id}+=$n;
        fail('duplicate_section') if $seen->{$id}>1;
        fail('ambiguous_topic') if $text =~ /(?<![A-Za-z0-9_-])\Q$key\E(?![A-Za-z0-9_-])/;
    }
    return $text;
}

sub verify_remote {
    my ($remote,$final,$old,$new,$allowed) = @_;
    my %files=map { $_=>sha256_hex($old->{$_}) } grep { !m{\Apublication(?:-ledger)?\.md\z} } keys %$old;
    fail('remote_hash_mismatch') unless equal(\%files,$remote->{files});
    if (exists $old->{'publication.md'}) {
        my ($record)=$old->{'publication.md'} =~ /\A# Dougle publication\n\n```json\n(.+)\n```\n\z/s;
        fail('remote_record_mismatch') unless $record && equal($json->decode($record),$remote);
    } elsif (!keys %$old) {
        fail('missing_remote') if @{$remote->{claims}} || @{$remote->{removed}//[]};
    }
    my ($r,$f)=map { claims($_) } ($remote,$final);
    my (%before,%after);
    my %paths=map { $_=>1 } (keys %$old,keys %$new);
    for my $path (sort keys %paths) {
        next unless $path =~ m{\Atopics/};
        my ($a,$b)=($old->{$path}//'', $new->{$path}//'');
        my $left=remainder($a,$r,$allowed,\%before);
        my $right=remainder($b,$f,$allowed,\%after);
        fail('unrelated_topic') if $left ne $right;
        fail('empty_topic') if !length($a) && !length($b) && (exists($old->{$path}) != exists($new->{$path}));
    }
    for my $id (keys %$allowed) {
        if ($r->{$id} && $f->{$id} && equal($r->{$id}{core},$f->{$id}{core})) {
            fail('retained_section_lost') if $before{$id} && !$after{$id};
            next;
        }
        fail('unmapped_old_claim') if $r->{$id} && !$before{$id} && grep { m{\Atopics/} } keys %$old;
        fail('unmapped_new_claim') if $f->{$id} && !$after{$id};
    }
    # Keep legacy introductions verbatim. Only index lines for actual file
    # changes may be added or removed, not arbitrary text in manifest.md.
    my $a=$old->{'manifest.md'}//'';
    my $b=$new->{'manifest.md'}//fail('missing_manifest');
    for my $p (sort keys %paths) {
        next unless $p =~ m{\A(?:sources|topics)/};
        $a =~ s/^- \Q$p\E\r?\n//m if !exists $new->{$p};
        $b =~ s/^- \Q$p\E\r?\n//m if !exists $old->{$p};
    }
    if (exists $old->{'manifest.md'}) {
        fail('manifest_changed') unless $a eq $b;
    } else {
        my $id=$final->{project};
        fail('manifest_invalid') unless $b =~ /\A# [^\r\n]+\nFormat: dougle-knowledge\/v1\nProject-ID: \Q$id\E\n\z/;
    }
}
1;
