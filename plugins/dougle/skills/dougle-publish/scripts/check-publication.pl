#!/usr/bin/env perl
# Read-only structural gate. Host still verifies source meaning and export scope.
use strict;
use warnings;
use JSON::PP;
use Digest::SHA qw(sha256_hex);
use File::Find;
use FindBin;
use Cwd qw(abs_path);
my $json = JSON::PP->new->canonical->utf8;
sub fail { die "publication_check: $_[0]\n" }
sub encoded { $json->encode($_[0]) }
sub read_bytes {
    my ($p) = @_;
    fail('unsafe_input') if -l $p || !-f $p;
    open my $f, '<:raw', $p or fail('read_failed'); local $/; return <$f>;
}
sub array { ref($_[0]) eq 'ARRAY' }
sub object { ref($_[0]) eq 'HASH' }
sub string { defined($_[0]) && !ref($_[0]) && length($_[0]) }
sub uniq {
    my ($values) = @_; my %seen;
    return [grep { !$seen{encoded($_)}++ } @$values];
}
sub union_field {
    my ($records, $field) = @_;
    return uniq([map { @{$_->{$field}} } @$records]);
}
sub contains_all {
    my ($actual, $required) = @_;
    my %found = map { encoded($_) => 1 } @$actual;
    return !grep { !$found{encoded($_)} } @$required;
}
# Read only the pending notes for the exact destination. No store contents go into the ledger.
sub repository {
    my ($repo) = @_;
    $repo =~ s/\s*\(.*$//;
    $repo =~ s{\Ahttps?://}{};
    $repo =~ s{\Agithub\.com/}{};
    $repo =~ s{/\z}{};
    $repo =~ s/\.git\z//;
    return lc $repo;
}
sub approved_removals {
    my ($data) = @_;
    my $plan = eval { $json->decode($data) };
    fail('removal_selection') unless object($plan) && array($plan->{remove}) && @{$plan->{remove}}
        && string($plan->{branch}) && string($plan->{repository}) && string($plan->{package});
    my $package = $plan->{package} =~ s{/\z}{}r;
    fail('removal_binding') unless $ENV{HOME} && !-l "$ENV{HOME}/.dougle";
    my $root = "$ENV{HOME}/.dougle/sharing";
    fail('removal_binding') if -l $root;
    opendir(my $dir, $root) or fail('removal_binding');
    my @bindings;
    for my $name (readdir $dir) {
        my $path = "$root/$name";
        next if $name =~ /^\./ || -l $path || !-f "$path/binding.md" || -l "$path/binding.md";
        my $text = read_bytes("$path/binding.md");
        my %fields;
        while ($text =~ /^[ \t*-]*(Repository|Branch|Package path|State|Pending operation):[ \t]*(.+?)[ \t\r]*$/gmi) {
            $fields{lc $1} = $2;
        }
        next if ($fields{state}//'') =~ /^removed\b/i;
        next if $fields{'pending operation'} && $fields{'pending operation'} !~ /^none\b/i;
        next unless repository($fields{repository}//'') eq repository($plan->{repository})
            && ($fields{branch}//'') eq $plan->{branch}
            && ($fields{'package path'}//'') =~ m{\A\Q$package\E/?\z};
        push @bindings, $path;
    }
    closedir $dir;
    fail('removal_binding') unless @bindings == 1;
    my %pending;
    for my $note (split /^## /m, read_bytes("$bindings[0]/removals.md")) {
        next unless $note =~ /\AR-\S+/;
        my ($id) = $note =~ /^- ID: (\S+)\s*$/m;
        my ($kind) = $note =~ /^- Kind: (claim|source)\s*$/m;
        next unless $id && $kind;
        $pending{$kind}{$id} = ($note =~ /^- State: pending\s*$/m) ? 1 : 0;
    }
    my %picked = (source=>{}, claim=>{});
    for my $entry (@{$plan->{remove}}) {
        fail('removal_selection') unless object($entry) && string($entry->{id}) && string($entry->{kind});
        my ($kind,$id) = @$entry{qw(kind id)};
        fail('removal_not_pending') unless $pending{$kind}{$id} && !$picked{$kind}{$id};
        $picked{$kind}{$id} = 1;
    }
    return (\%picked, $package, $plan->{only});
}
if (@ARGV == 1 && $ARGV[0] eq '--check-removals') {
    approved_removals(do { local $/; <STDIN> });
    exit 0;
}
@ARGV >= 5 or fail('usage BASE LOCAL REMOTE FINAL STAGE [--resolve APPROVAL|--propose PROPOSAL] [--removals SELECTION] [--questions REF ...]');
my ($bp, $lp, $rp, $fp, $stage, @selection) = @ARGV;
my @raw = map { read_bytes($_) } ($bp, $lp, $rp, $fp);
my @snap = map { eval { $json->decode($_) } // fail('invalid_json') } @raw;
# A separate, explicit approval is bound to the exact remote projection and the
# proposed local claims. It must be renewed if the disputed inputs change.
my %resolve;
my $proposal=@selection && $selection[0] eq '--propose';
if ($proposal || (@selection && $selection[0] eq '--resolve')) {
    my $entries=$proposal ? 'proposed' : 'approved';
    shift @selection;
    fail('resolution_required') unless @selection;
    my $bytes = read_bytes(shift @selection);
    my $approval = eval { $json->decode($bytes) };
    fail('resolution_stale') unless object($approval)
        && ($approval->{remote}//'') eq sha256_hex($raw[2])
        && ($approval->{local}//'') eq sha256_hex($raw[1])
        && !exists($approval->{$proposal ? 'approved' : 'proposed'})
        && array($approval->{$entries}) && @{$approval->{$entries}};
    for my $entry (@{$approval->{$entries}}) {
        fail('resolution_invalid') unless object($entry) && string($entry->{id})
            && string($entry->{reason}) && $entry->{reason} =~ /\S/
            && object($entry->{evidence}) && !exists $resolve{$entry->{id}};
        $resolve{$entry->{id}} = $entry;
    }
}
my @maps;
my @removals;
for my $s (@snap) {
    fail('invalid_snapshot') unless object($s) && ($s->{format}//'') eq 'dougle-publication/v1'
        && string($s->{project}) && array($s->{claims}) && object($s->{files});
    fail('project_mismatch') unless $s->{project} eq $snap[0]->{project};
    my %map;
    for my $c (@{$s->{claims}}) {
        fail('invalid_claim') unless object($c) && string($c->{id}) && string($c->{scope})
            && object($c->{core}) && string($c->{core}->{statement})
            && array($c->{evidence}) && array($c->{history}) && array($c->{dependencies})
            && array($c->{alternatives}) && @{$c->{evidence}};
        fail('duplicate_id') if exists $map{$c->{id}};
        # Scope and dependencies participate in equality; no implicit aliasing/order sorting.
        fail('core_scope_mismatch') unless ($c->{core}->{scope}//'') eq $c->{scope};
        fail('core_dependencies_mismatch') unless encoded($c->{core}->{dependencies}) eq encoded($c->{dependencies});
        for my $e (@{$c->{evidence}}) {
            fail('invalid_evidence') unless object($e) && string($e->{source})
                && string($e->{revision}) && string($e->{locator}) && string($e->{provenance});
        }
        fail('invalid_status') unless ($c->{status}//'') =~ /\A(?:needs_recheck|verified|unresolved|withdrawn)\z/;
        fail('withdrawal_reason_missing') if $c->{status} eq 'withdrawn' && !string($c->{core}->{withdrawal_reason});
        if (exists $c->{conflicts}) {
            fail('conflict_links_invalid') unless array($c->{conflicts})
                && !grep { !string($_) || $_ eq $c->{id} } @{$c->{conflicts}};
            fail('unresolved_mark_missing') if @{$c->{conflicts}} && $c->{status} ne 'unresolved';
        }
        $map{$c->{id}} = $c;
    }
    push @maps, \%map;
    # Explicit removal list: the only deletion instruction. Omission never deletes.
    my $removed = exists $s->{removed} ? $s->{removed} : [];
    fail('invalid_removal_list') unless array($removed);
    my %rm = (claim=>{}, source=>{});
    for my $e (@$removed) {
        fail('invalid_removal_entry') unless object($e) && string($e->{id}) && string($e->{reason})
            && ($e->{kind}//'') =~ /\A(?:claim|source)\z/
            && string($e->{removed_at}) && $e->{removed_at} =~ /\A\d{4}-\d{2}-\d{2}T/;
        fail('removal_entry_unsafe') if length($e->{reason}) > 200
            || $e->{reason} =~ m{(?:\A|\s)(?:/|~/|[A-Za-z]:\\)} || $e->{reason} =~ /[\r\n]/;
        fail('duplicate_removal') if exists $rm{$e->{kind}}{$e->{id}};
        $rm{$e->{kind}}{$e->{id}} = 1;
    }
    for my $id (keys %{$rm{claim}}) { fail('removed_claim_present') if exists $map{$id} }
    push @removals, \%rm;
}
my ($b, $l, $r, $f) = @maps;
my ($rb, $rl, $rr, $rf) = @removals;
# Every new removal must match the confirmed selection, including kind, in both L and F.
my ($picked, $package, $only) = ({claim=>{}, source=>{}}, undef, 0);
if (@selection && $selection[0] eq '--removals') {
    shift @selection;
    fail('removal_selection') unless @selection;
    ($picked, $package, $only) = approved_removals(read_bytes(shift @selection));
    fail('removal_binding') unless $package eq "knowledge/$snap[2]{project}";
}
for my $kind ('claim','source') {
    for my $set ($rl,$rf) {
        my %added = map { $_=>1 } grep { !$rr->{$kind}{$_} } keys %{$set->{$kind}};
        fail('removal_selection') unless encoded(\%added) eq encoded($picked->{$kind});
    }
}
for my $id (keys %{$picked->{claim}}) {
    fail('untracked_removal') unless $b->{$id} || $r->{$id};
    fail('removal_conflicts_change') unless $b->{$id} && $r->{$id} && encoded($b->{$id}) eq encoded($r->{$id});
}
for my $id (keys %{$picked->{source}}) {
    my $path = "sources/$id.md";
    fail('removal_conflicts_change') unless ($snap[0]{files}{$path}//'') eq ($snap[2]{files}{$path}//'');
    fail('removed_source_present') if exists $snap[3]{files}{$path};
}
for my $path (keys %{$snap[2]{files}}) {
    next unless $path =~ m{\Asources/(.+)\.md\z};
    fail('source_omitted') unless exists $snap[3]{files}{$path} || $picked->{source}{$1};
}
if (keys %{$picked->{source}}) {
    my %affected = map { $_=>1 } (keys %$b, keys %$r);
    for my $cid (keys %affected) {
        my @before = map { @{$_->{evidence}} } grep { defined } ($b->{$cid}, $r->{$cid});
        next unless grep { $picked->{source}{$_->{source}} } @before;
        fail('removal_conflicts_change') unless encoded($b->{$cid}) eq encoded($r->{$cid});
    }
}
# Deletions are independent of the selected questions. Never expand their addition scope.
if (@selection || $only) {
    my $rows = [];
    if (@selection) {
        fail('question_selection_required') unless shift(@selection) eq '--questions' && @selection;
        my $helper = "$FindBin::Bin/../../dougle-ask/assets/materials.pl";
        open my $pipe, '-|', $^X, $helper, 'select', @selection or fail('question_unavailable');
        $rows = eval { $json->decode(do { local $/; <$pipe> }) };
        close $pipe or fail('question_unavailable');
        fail('question_unavailable') unless array($rows) && @$rows;
    }
    my (%allowed, %source);
    fail('removal_only') if $only && keys %$l;
    for my $q (@$rows) {
        $allowed{$_} = 1 for ($q->{id}, @{$q->{claims}});
        $source{$_} = 1 for @{$q->{sources}};
    }
    for my $id (keys %$l) {
        fail('question_claim_scope') unless $allowed{$id};
        my $claim = $l->{$id};
        fail('question_source_scope') if grep { !$source{$_->{source}} } @{$claim->{evidence}};
        fail('question_dependency_scope') if grep { !$allowed{$_} } @{$claim->{dependencies}};
    }
    for my $id (keys %$r, keys %$f) {
        next if $allowed{$id} && $l->{$id};
        next if $picked->{claim}{$id};
        my $expected = $r->{$id};
        if ($expected) {
            my @left = grep { !$picked->{source}{$_->{source}} } @{$expected->{evidence}};
            if (@left < @{$expected->{evidence}}) {
                my $status = $expected->{status} eq 'verified' ? 'needs_recheck' : $expected->{status};
                $expected = {%$expected, evidence=>\@left, status=>$status};
            }
        }
        fail('question_remote_scope') unless encoded($expected) eq encoded($f->{$id});
    }
    # Only a reselected, live local item can retire its remote tombstone.
    my %back = map { $_->{source} => 1 } map { @{$_->{evidence}} } values %$l;
    for my $old (@{$snap[2]{removed}//[]}) {
        my $id = $old->{id};
        next if $old->{kind} eq 'claim' ? ($l->{$id} && $f->{$id}) : $back{$id};
        fail('question_removal') unless contains_all($snap[3]{removed}//[], [$old]);
    }
    for my $path (keys %{$snap[3]{files}}, keys %{$snap[2]{files}}) {
        next unless $path =~ m{\Asources/(.+)\.md\z};
        next if $source{$1} || $picked->{source}{$1};
        fail('question_source_file_scope') unless ($snap[2]{files}{$path}//'') eq ($snap[3]{files}{$path}//'');
    }
}
for my $c (values %$f) {
    fail('removed_source_present') if grep { $rf->{source}{$_->{source}} } @{$c->{evidence}};
}
my %published_sources = map { $_->{source} => 1 } map { @{$_->{evidence}} } (values %$b, values %$r);
for my $kind ('claim', 'source') {
    for my $id (keys %{$rf->{$kind}}) {
        my $carried = $rb->{$kind}{$id} || $rr->{$kind}{$id};
        my $published = $kind eq 'claim' ? ($b->{$id} || $r->{$id}) : $published_sources{$id};
        fail('untracked_removal') unless $carried || ($rl->{$kind}{$id} && $published);
    }
    for my $rmap ($rb, $rl, $rr) {
        for my $id (keys %{$rmap->{$kind}}) {
            next if $rf->{$kind}{$id};
            my $back = $kind eq 'claim' ? exists $f->{$id}
                : grep { $_->{source} eq $id } map { @{$_->{evidence}} } values %$f;
            fail('removal_lost') unless $back;
        }
    }
}
my %ids = map { $_ => 1 } (keys %$b, keys %$l, keys %$r, keys %$f);
my @decisions;
for my $id (sort keys %ids) {
    my ($bc,$lc,$rc,$fc) = map { $_->{$id} } @maps;
    if ($rf->{claim}{$id}) {
        # A side without its own removal entry must not have changed the claim since B.
        for my $pair ([$lc,$rl], [$rc,$rr]) {
            my ($sc, $srm) = @$pair;
            next unless $sc && !$srm->{claim}{$id};
            fail('removal_conflicts_change') unless $bc && encoded($sc) eq encoded($bc);
        }
        push @decisions, {id=>$id, decision=>'REMOVE'};
        next;
    }
    fail('missing_claim') unless $fc;
    my @inputs = grep { defined } ($bc,$lc,$rc);
    fail('untracked_new_claim') unless @inputs;
    fail('identity_scope_collision') if grep { $_->{scope} ne $fc->{scope} } @inputs;
    my $same = sub { defined($_[0]) && defined($_[1]) && encoded($_[0]->{core}) eq encoded($_[1]->{core}) };
    my ($winner, $decision);
    if (!$bc) {
        if (!$lc) { ($winner,$decision)=($rc,'KEEP_REMOTE') }
        elsif (!$rc) { ($winner,$decision)=($lc,'ADD_LOCAL') }
        elsif ($same->($lc,$rc)) { ($winner,$decision)=($rc,'SAME') }
        else { $decision='CONFLICT' }
    } elsif (!$lc && !$rc) { ($winner,$decision)=($bc,'RETAIN_BASE') }
    elsif (!$lc) { ($winner,$decision)=($rc,'KEEP_REMOTE') }
    elsif (!$rc) { ($winner,$decision)=($lc,'KEEP_LOCAL') }
    elsif ($same->($lc,$rc)) { ($winner,$decision)=($rc,'SAME') }
    elsif ($same->($lc,$bc)) { ($winner,$decision)=($rc,'REMOTE_CHANGE') }
    elsif ($same->($rc,$bc)) { ($winner,$decision)=($lc,'LOCAL_CHANGE') }
    else { $decision='CONFLICT' }
    fail('evidence_lost') unless contains_all($fc->{evidence},
        [grep { !$rf->{source}{$_->{source}} } @{union_field(\@inputs,'evidence')}]);
    my $history = union_field(\@inputs, 'history');
    push @$history, map { $_->{core} } grep { encoded($_->{core}) ne encoded($fc->{core}) } @inputs;
    fail('history_lost') unless contains_all($fc->{history}, $history);
    # R may have archived B's dispute. Still require its evidence and history
    # above, and a new, matching resolution event in R before retiring it.
    my @active = @inputs;
    if ($bc && $rc && $bc->{status} eq 'unresolved' && $rc->{status} ne 'unresolved') {
        for my $event (@{$rc->{history}}) {
            next unless object($event) && string($event->{resolution}) && $event->{resolution} =~ /\S/
                && object($event->{evidence}) && contains_all($rc->{evidence}, [$event->{evidence}])
                && array($event->{alternatives}) && array($event->{conflicts})
                && contains_all($event->{alternatives}, $bc->{alternatives})
                && contains_all($event->{conflicts}, $bc->{conflicts}//[])
                && !contains_all($bc->{history}, [$event]);
            @active = grep { defined } ($lc, $rc);
            last;
        }
    }
    my $alternatives = union_field(\@active, 'alternatives');
    # Existing unresolved alternatives cannot be silently resolved by this automatic gate.
    push @$alternatives, map { $_->{core} } @inputs if $decision eq 'CONFLICT';
    my $links = uniq([map { @{$_->{conflicts}//[]} } @active]);
    my $current = $fc->{conflicts}//[];
    fail('conflict_peer_missing') if grep { !exists $f->{$_} } @$current;
    if (my $approval = delete $resolve{$id}) {
        fail('resolution_not_disputed') unless $lc && $rc && $rc->{status} eq 'unresolved'
            && (@{$rc->{alternatives}} || @{$rc->{conflicts}//[]});
        fail('resolution_disputed') if $decision eq 'CONFLICT'
            || !contains_all($rc->{alternatives}, $alternatives)
            || !contains_all($rc->{conflicts}//[], $links);
        fail('resolution_evidence_missing') unless contains_all($lc->{evidence}, [$approval->{evidence}]);
        fail('resolution_invalid') unless $same->($lc,$fc) && $fc->{status} eq 'needs_recheck'
            && !@$current && !@{$fc->{alternatives}};
        my $event = {resolution=>$approval->{reason}, evidence=>$approval->{evidence},
                     alternatives=>$rc->{alternatives}, conflicts=>$rc->{conflicts}//[]};
        fail('resolution_history_missing') unless contains_all($fc->{history}, [$event]);
        $decision = $proposal ? 'PROPOSE_RESOLUTION' : 'RESOLVE';
    } else {
        fail('alternative_lost') unless contains_all($fc->{alternatives}, $alternatives);
        fail('conflict_link_lost') unless contains_all($current, $links);
        if ($decision eq 'CONFLICT' || @$alternatives || @$current) {
            fail('unresolved_mark_missing') unless $fc->{status} eq 'unresolved';
            fail('invented_conflict_core') unless grep { encoded($_->{core}) eq encoded($fc->{core}) } @inputs;
        } else {
            fail('wrong_merge_core') unless $same->($fc,$winner);
            # Publication/byte equality is not a source freshness certificate.
            fail('new_verification_claim') if $fc->{status} eq 'verified' &&
                !grep { $_->{status} eq 'verified' && encoded($_) eq encoded($fc) } @inputs;
        }
    }
    fail('withdrawal_state_lost') if grep { $_->{status} eq 'withdrawn' && encoded($_->{core}) eq encoded($fc->{core}) && $fc->{status} ne 'withdrawn' && $fc->{status} ne 'unresolved' } @inputs;
    my @deps = @{$fc->{dependencies}};
    for my $alternative (@{$fc->{alternatives}}) {
        fail('invalid_alternative') unless object($alternative) && array($alternative->{dependencies});
        push @deps, @{$alternative->{dependencies}};
    }
    for my $dep (@deps) {
        fail('dependency_missing') unless string($dep) && exists $f->{$dep};
        fail('dependency_not_verified') if $fc->{status} eq 'verified' && $f->{$dep}->{status} ne 'verified';
    }
    push @decisions, {id=>$id, decision=>$decision};
}
fail('resolution_unused') if keys %resolve;
fail('unsafe_stage') if -l $stage || !-d $stage;
$stage = abs_path($stage);
my %actual;
find({no_chdir=>1, wanted=>sub {
    my $p=$File::Find::name;
    fail('unsafe_package_entry') if -l $p || (!-f $p && !-d $p);
    return if -d $p;
    my $rel=substr($p,length($stage)+1);
    return if $rel eq 'publication.md' || $rel eq 'publication-ledger.md';
    $actual{$rel}=sha256_hex(read_bytes($p));
}}, $stage);
fail('package_bytes_mismatch') unless encoded(\%actual) eq encoded($snap[3]->{files});
my $removed_final = exists $snap[3]->{removed} ? $snap[3]->{removed} : [];
if (@$removed_final) {
    fail('removal_list_mismatch') unless -f "$stage/removed.md" && !-l "$stage/removed.md"
        && read_bytes("$stage/removed.md") eq "# Dougle removals\n\n```json\n" . encoded($removed_final) . "\n```\n";
} else {
    fail('removal_list_mismatch') if -e "$stage/removed.md";
}
fail('manifest_not_staged') unless read_bytes("$stage/publication.md") eq "# Dougle publication\n\n```json\n" . $raw[3] . "\n```\n";
my $receipt={format=>'dougle-publication-ledger/v1', project=>$snap[3]->{project},
    inputs=>{base=>sha256_hex($raw[0]),local=>sha256_hex($raw[1]),remote=>sha256_hex($raw[2])},
    final=>sha256_hex($raw[3]), decisions=>\@decisions, removed=>$removed_final, files=>\%actual,
    guarantee=>'structural_only; source meaning, authorized scope and sensitive scan required'};
print "# Dougle publication ledger\n\n```json\n", encoded($receipt), "\n```\n";
