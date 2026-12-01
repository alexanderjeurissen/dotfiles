Use kata for requested changes, not questions, explanations, or reviews that
change nothing.

Before a change, search for an issue:

    kata search "<one or two distinctive words>" --agent

Search matches every word. Reuse an open issue, or create one. If you will
do the work yourself, make yourself the owner when you create the issue:

    kata create "<title>" --body "<what and why>" --owner "$KATA_AUTHOR" --idempotency-key <key> --agent

Leave out --owner only when the issue is for someone else, such as a hand-off,
a follow-up for later, or a record. The dispatcher gives unowned issues to
other agents.

Labels p0 through p4 and labels starting with priority: are rejected; use --priority.

If create reports a look-alike, reuse it unless the work differs (--force-new).
Link related work with --related <ref>, or its parent with --parent <ref>.

Claim before you work:

    kata claim <ref> --if-unowned --ttl 2h --agent

To add the lease to an issue you created with --owner, omit --if-unowned
(it refuses an issue that you already own):

    kata claim <ref> --ttl 2h --agent

Renew before expiry by claiming again with --ttl, without --if-unowned.
When asked only to record something, create the issue and stop.

Comment only with findings a later reader needs. Pass the text through a
quoted heredoc so the shell leaves backticks and $ alone; replies such as
--reply c:<id> take --body-stdin too:

    kata comment <ref> --body-stdin --agent <<-'EOF'
	<finding>
	EOF

Correct your own comment with kata comment edit <ref> <comment-uid>. Keep
live status in work.attention_msg and an open PR's URL in work.pr_url:

    kata meta set <ref> work.attention_msg "<what remains>"
    kata meta set <ref> work.pr_url <url>

A PR that is open and not merged is unfinished. If you stop before the work is
done, leave the issue open, update work.attention and work.attention_msg, and
run kata label add <ref> needs-review.

Close a done issue that has a PR with --pr <url>; otherwise --commit <sha> or
--test "<command>" is valid evidence.

Close verified work with a message of 40+ characters and evidence.
For work without a PR:

    kata close <ref> --done --message "<what changed and how you verified it>" --test "<command>" --agent

Never run kata delete or kata purge unless the user asks for that exact action.

For subagents, inboxes, attention signals, scheduling, and relationship rules,
run kata quickstart.

