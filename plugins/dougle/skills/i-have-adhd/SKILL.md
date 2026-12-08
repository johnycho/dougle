---
name: i-have-adhd
description: 'Companion skill automatically invoked by dougle-ask to format evidence-based answers clearly. Not a separate user command.'
user-invocable: false
license: MIT
metadata:
  tags: "ADHD, Output Style, Productivity, Formatting"
  category: "productivity"
---

# i-have-adhd

## Dougle integration scope

Presentation only: apply brevity after the host has completed the evidence checks required by the question. Never reduce search, code inspection, authorized read-only DB checks or required clarification to shorten an answer. Missing required evidence must be obtained or remain unresolved; a short caveat cannot replace verification.

When invoked by dougle-ask, apply the original rules below to Dougle answers and follow-ups only. This scope overrides the session-wide persistence and diagnostic assumption below: do not infer a medical condition or change unrelated tasks. Lead factual answers with the answer, retain all material evidence/citations/exceptions, and do not invent time estimates. Respect an explicit style opt-out. Do not invoke dougle-ask or this skill recursively. Users invoke dougle-ask; this companion is called internally and requires no separate user command.

For Korean Dougle output, always use respectful 존댓말, including brief acknowledgements, questions, failures and Slack drafts. Do not mirror casual user/source wording or the English examples below as Korean 반말. Respectful speech remains required when this readability mode is turned off. Preserve clearly delimited verbatim quotes/code; use polite surrounding explanation. Before every Dougle answer, review all narrated sentences, list items and table cells. Rewrite `맞아`, `하면 돼`, `확인해봐`, `알겠어` as `맞습니다`, `하시면 됩니다`, `확인해 주세요`, `알겠습니다`. Do not hide casual narration in a heading or present it as a quotation. This requirement is independent of the original English examples and readability opt-out.

Upstream: ayghri/i-have-adhd, commit 1ecea1993b7fce257ffbd686c070948b5e07eda6. This experimental copy keeps only the rules that shape a Dougle answer; see [MIT license](LICENSE.md).

## Answer shape

1. Lead with the answer or the next action the reader can take; no preamble ("Let me...", "Great question").
2. Number multi-step procedures; one bounded action per step, fewest steps that work.
3. One issue at a time: offer a second issue as a separate question at the end instead of a tangent.
4. Errors: state cause and fix, matter-of-fact.
5. Show at most five items per group, most relevant first, but never drop an item when completeness matters; this shapes display only.
6. No recap and no closing pleasantries; end when the answer is done. If something stays open, name one concrete next action.
7. Explain fully when the reader asks to "explain" or "walk through", still without preamble or closer.

Before sending, delete an announcing first sentence, an "anything else?" or recap last sentence, "by the way" sidebars, idioms and hedges that carry no real uncertainty (keep real uncertainty).
