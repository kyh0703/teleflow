# V1.4 Close And Next Milestone Decision Execution Plan

**Goal**
`v1.4`를 `close-ready`에서 실제 close summary 단계로 진전시킨다. Phase 17~19 근거와 2026-03-20 settings 후속 작업을 다시 정렬해 프로젝트 문서가 같은 현재 상태를 말하도록 만들고, 다음 마일스톤 planning이 어디서 시작돼야 하는지 명시한다.

**References**
- `docs/AGENTS.md`
- `docs/PLANS.md`
- `docs/project/overview.md`
- `docs/project/state.md`
- `docs/project/roadmap.md`
- `docs/product-specs/active/v1.4-core-call-stability.md`
- `docs/exec-plans/completed/2026-03-19-phase17-core-call-regression-matrix.md`
- `docs/exec-plans/completed/2026-03-19-phase18-regression-verification-hardening.md`
- `docs/exec-plans/completed/2026-03-19-phase19-performance-ready-baseline.md`
- `docs/exec-plans/completed/2026-03-20-settings-general-theme-and-sip-ia.md`
- `docs/exec-plans/completed/2026-03-20-pbx-settings-header-simplification.md`
- `docs/product-specs/archive/milestones/v1.0/audit.md`
- `docs/product-specs/archive/milestones/v1.1/audit.md`

**Milestone Scope**
- In:
  - `v1.4` close summary에 필요한 source-of-truth와 증거를 다시 확인
  - project docs와 recent completed plans 사이의 불일치 정리
  - `v1.4`를 archive/complete로 넘길지, close-ready 유지로 둘지 판단 기준 고정
  - 다음 마일스톤 planning의 시작점과 follow-up plan 필요 여부 명시
- Out:
  - 신규 기능 구현
  - settings UI 추가 변경
  - broad refactor 또는 route/store rename
  - `v2.0` 세부 요구사항 구현

**Success Criteria**
- `docs/project/state.md`, `docs/project/overview.md`, `docs/project/roadmap.md`가 같은 현재 상태와 다음 단계를 가리킨다.
- `v1.4`가 왜 아직 active인지 또는 왜 archive 가능한지가 문서 근거로 설명된다.
- 다음 마일스톤 planning을 어디서 시작할지 한 문서 안에서 결정된다.
- active exec plan이 비어 있지 않고, finish가 읽을 수 있는 handoff가 준비된다.

## Planned Files
- Create:
  - `docs/exec-plans/active/2026-03-22-v1-4-close-and-next-milestone.md`
- Modify:
  - `docs/project/overview.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/product-specs/active/v1.4-core-call-stability.md`
- Create if close path selects archive:
  - `docs/product-specs/archive/milestones/v1.4/requirements.md`
  - `docs/product-specs/archive/milestones/v1.4/roadmap.md`
  - `docs/product-specs/archive/milestones/v1.4/audit.md`
- Read:
  - `docs/project/overview.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/product-specs/active/v1.4-core-call-stability.md`
  - `docs/exec-plans/completed/2026-03-19-phase17-core-call-regression-matrix.md`
  - `docs/exec-plans/completed/2026-03-19-phase18-regression-verification-hardening.md`
  - `docs/exec-plans/completed/2026-03-19-phase19-performance-ready-baseline.md`
  - `docs/exec-plans/completed/2026-03-20-settings-general-theme-and-sip-ia.md`
  - `docs/exec-plans/completed/2026-03-20-pbx-settings-header-simplification.md`
  - `docs/product-specs/archive/milestones/v1.0/audit.md`
  - `docs/product-specs/archive/milestones/v1.1/audit.md`
- Test:
  - `rg -n "v1.4|close-ready|Next Step|다음 단계|settings|SIP|PBX" docs/project/overview.md docs/project/state.md docs/project/roadmap.md docs/product-specs/active/v1.4-core-call-stability.md`
  - `git diff -- docs/project/overview.md docs/project/state.md docs/project/roadmap.md docs/product-specs/active/v1.4-core-call-stability.md docs/product-specs/archive/milestones/v1.4 docs/exec-plans/active/2026-03-22-v1-4-close-and-next-milestone.md`
- Docs to update:
  - `docs/exec-plans/active/2026-03-22-v1-4-close-and-next-milestone.md`
  - `docs/project/overview.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/product-specs/active/v1.4-core-call-stability.md`
  - `docs/product-specs/archive/milestones/v1.4/requirements.md`
  - `docs/product-specs/archive/milestones/v1.4/roadmap.md`
  - `docs/product-specs/archive/milestones/v1.4/audit.md`
  - `docs/exec-plans/completed/2026-03-22-v1-4-close-and-next-milestone.md`

## Task 1: Freeze The Close Boundary
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- current source-of-truth docs and recent completed plans are readable
**Exit criteria:**
- the plan states whether 2026-03-20 settings work is part of the `v1.4` close narrative or a post-`v1.4` follow-up
- missing evidence and stale docs are explicitly listed

- [x] Re-read the Phase 17~19 handoff sections and extract the exact claims that justify `v1.4 close-ready`.
  - Files:
    - `docs/exec-plans/completed/2026-03-19-phase17-core-call-regression-matrix.md`
    - `docs/exec-plans/completed/2026-03-19-phase18-regression-verification-hardening.md`
    - `docs/exec-plans/completed/2026-03-19-phase19-performance-ready-baseline.md`
  - Run:
    - `rg -n "Ready for finish|Finish Result|Finish Entry Criteria|Handoff to Finish|Follow-up candidates" docs/exec-plans/completed/2026-03-19-phase17-core-call-regression-matrix.md docs/exec-plans/completed/2026-03-19-phase18-regression-verification-hardening.md docs/exec-plans/completed/2026-03-19-phase19-performance-ready-baseline.md`
  - Expected:
    - A zero-context reader can point to the exact proof that `v1.4` met its documented scope.
  - Commit intent:
    - freeze the close evidence before changing any status docs
  - Commit plan:
    - Code commit draft:
      - none
    - Docs commit draft:
      - document the exact close boundary for `v1.4`
  - Verification result:
    - 완료. Phase 17과 Phase 18은 각각 다음 phase만 follow-up milestone로 넘겼고, Phase 19 `Finish Result`는 `v1.4 milestone is now close-ready from a docs and verification perspective`라고 명시한다. 또한 `Follow-up candidates`에 `v1.4 milestone close summary`가 남아 있어 현재 작업의 직접 선행 근거가 된다.
  - Commit evidence:
    - Code:
    - Docs:
  - Notes:
    - do not infer completion from memory; only use recorded handoff evidence
- [x] Reconcile 2026-03-20 settings plans with the `v1.4` source-of-truth docs and decide whether they extend the milestone narrative or stay as post-close follow-up work.
  - Files:
    - `docs/exec-plans/completed/2026-03-20-settings-general-theme-and-sip-ia.md`
    - `docs/exec-plans/completed/2026-03-20-pbx-settings-header-simplification.md`
    - `docs/project/overview.md`
    - `docs/project/state.md`
    - `docs/project/roadmap.md`
  - Run:
    - `rg -n "Goal|Milestone Scope|Success Criteria|Next Step|다음 단계|Current Milestone" docs/exec-plans/completed/2026-03-20-settings-general-theme-and-sip-ia.md docs/exec-plans/completed/2026-03-20-pbx-settings-header-simplification.md docs/project/overview.md docs/project/state.md docs/project/roadmap.md`
  - Expected:
    - The plan records whether those settings changes should alter the milestone story or only the recent-activity story.
  - Commit intent:
    - avoid mixing post-close cleanup into the wrong milestone summary
  - Commit plan:
    - Code commit draft:
      - none
    - Docs commit draft:
      - align recent completed work with the project narrative
  - Verification result:
    - 완료. 두 settings plan의 goal/scope/success criteria는 theme toggle 이동, `PBX` -> `SIP` 표시명 정리, settings header 단순화에 한정돼 있고 `v1.4-core-call-stability` 요구사항과 직접 연결되지 않는다. 따라서 2026-03-20 작업은 `v1.4` 본문 확장이 아니라 post-close UI polish로 분류한다. 현재 stale 상태는 `docs/project/overview.md`와 `docs/project/state.md`가 최근 activity에 이 두 completed plan을 반영하지 못하고 있다는 점, 그리고 `docs/product-specs/active/v1.4-core-call-stability.md`가 여전히 `Status: Active`로 남아 있다는 점이다.
  - Commit evidence:
    - Code:
    - Docs:
  - Notes:
    - if the settings work is orthogonal to `v1.4`, keep it as recent follow-up rather than retroactively expanding the milestone scope

## Task 2: Write The V1.4 Close Narrative
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- Task 1 has fixed the close boundary and any post-close follow-up classification
**Exit criteria:**
- project docs say one consistent thing about `v1.4`
- the active v1.4 spec makes the close state explicit
- the archive decision is either executed or explicitly deferred with justification

- [x] Update the project-level status docs so they describe the same current state, recent activity, and next step after the `v1.4` close review.
  - Files:
    - `docs/project/overview.md`
    - `docs/project/state.md`
    - `docs/project/roadmap.md`
  - Run:
    - `rg -n "Latest Release|Current Milestone|Next Step|최근 활동|다음 단계|마일스톤 상태" docs/project/overview.md docs/project/state.md docs/project/roadmap.md`
  - Expected:
    - No doc says `close-ready` while another implies active implementation without explanation.
  - Commit intent:
    - make project-level source-of-truth coherent again
  - Commit plan:
    - Code commit draft:
      - none
    - Docs commit draft:
      - align project docs to the `v1.4` close decision
  - Verification result:
    - 완료. `overview.md`, `state.md`, `roadmap.md`를 모두 `v1.4 close complete` 기준으로 정렬했고, 2026-03-20 settings 작업은 post-close UI polish로 최근 이력에만 남겼다. 다음 단계는 모두 `docs/exec-plans/active/2026-03-22-v2-0-discovery-and-spec.md` 생성으로 통일했다.
  - Commit evidence:
    - Code:
      - none
    - Docs:
      - not committed in this session
  - Notes:
    - include 2026-03-20 settings work in recent history if it is not part of the milestone scope
- [x] Update `docs/product-specs/active/v1.4-core-call-stability.md` to show the actual lifecycle state after the close review.
  - Files:
    - `docs/product-specs/active/v1.4-core-call-stability.md`
  - Run:
    - `rg -n "^\\*\\*Status\\*\\*|## 다음 작업|## 검증 기준" docs/product-specs/active/v1.4-core-call-stability.md`
  - Expected:
    - The spec no longer reads like unstarted work when the milestone is already close-ready or closed.
  - Commit intent:
    - keep the active product spec honest about milestone lifecycle
  - Commit plan:
    - Code commit draft:
      - none
    - Docs commit draft:
      - mark `v1.4` lifecycle state explicitly in the active spec
  - Verification result:
    - 완료. `Status`를 `Close-Complete (Archive Pending Successor Spec)`로 바꾸고, `상태 메모`에 archive defer 이유와 다음 planning target을 적었다. 16개 requirement checkbox도 모두 `[x]`로 갱신해 더 이상 미착수 문서처럼 보이지 않게 했다.
  - Commit evidence:
    - Code:
      - none
    - Docs:
      - not committed in this session
  - Notes:
    - if archive is deferred until a successor spec exists, say that directly in the spec
- [x] Decide whether `v1.4` should be archived now or only after the successor milestone source-of-truth exists, then make the minimal doc move needed.
  - Files:
    - `docs/product-specs/active/v1.4-core-call-stability.md`
    - `docs/product-specs/archive/milestones/v1.4/requirements.md`
    - `docs/product-specs/archive/milestones/v1.4/roadmap.md`
    - `docs/product-specs/archive/milestones/v1.4/audit.md`
  - Run:
    - `find docs/product-specs/archive/milestones -maxdepth 2 -type f | sort`
  - Expected:
    - The repository has a documented lifecycle decision for `v1.4`; it is not left ambiguous.
  - Commit intent:
    - close the milestone lifecycle without guesswork
  - Commit plan:
    - Code commit draft:
      - none
    - Docs commit draft:
      - archive `v1.4` or record the explicit defer condition
  - Verification result:
    - 완료. archive milestone 폴더를 확인한 결과 `v1.4`용 archive package는 아직 없고, successor milestone source-of-truth도 부재했다. 따라서 이번 턴에서는 archive 문서를 새로 만들지 않고, `active/v1.4-core-call-stability.md`와 project docs에 `archive pending successor spec` 결정을 명시하는 최소 변경만 적용했다.
  - Commit evidence:
    - Code:
      - none
    - Docs:
      - not committed in this session
  - Notes:
    - use `v1.0` and `v1.1` archive docs as structure references only; do not force an audit format that does not match current evidence

## Task 3: Define The Next Milestone Entry Point
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- Task 2 has made the `v1.4` lifecycle state explicit
**Exit criteria:**
- the repository has one clear next planning target
- follow-up work is framed as a milestone candidate, not a hidden side task

- [x] Decide whether the next planning target is a full successor milestone or a smaller discovery/cleanup milestone, and record the rationale in project docs plus this active plan.
  - Files:
    - `docs/project/overview.md`
    - `docs/project/state.md`
    - `docs/project/roadmap.md`
    - `docs/exec-plans/active/2026-03-22-v1-4-close-and-next-milestone.md`
  - Run:
    - `rg -n "v2.0|고급 시나리오|SIP 래더|settings|theme|SIP" docs/project/overview.md docs/project/state.md docs/project/roadmap.md docs/exec-plans/completed/2026-03-20-settings-general-theme-and-sip-ia.md docs/exec-plans/completed/2026-03-20-pbx-settings-header-simplification.md`
  - Expected:
    - The next step is named concretely enough that the next plan author does not have to rediscover it.
  - Commit intent:
    - replace the vague “next milestone decision” placeholder with an explicit planning entry point
  - Commit plan:
    - Code commit draft:
      - none
    - Docs commit draft:
      - define the next planning target after `v1.4`
  - Verification result:
    - 완료. roadmap에 이미 `v2.0: 고급 시나리오 + SIP 래더` 후보가 있었지만 실행 가능한 요구사항 수준으로는 구체화되지 않았다. 따라서 다음 target은 곧바로 구현 milestone이 아니라 `v2.0 discovery/spec` planning으로 고정했고, rationale은 고급 시나리오와 SIP 래더 범위를 먼저 definition 해야 successor milestone source-of-truth를 만들 수 있기 때문이라고 project docs에 반영했다.
  - Commit evidence:
    - Code:
      - none
    - Docs:
      - not committed in this session
  - Notes:
    - if the answer is still “needs discovery”, write the exact discovery scope rather than a generic placeholder
- [x] If a follow-up active plan is needed, create it or record the exact target filename that should be created next.
  - Files:
    - `docs/exec-plans/active/2026-03-22-v1-4-close-and-next-milestone.md`
  - Run:
    - `ls -la docs/exec-plans/active`
  - Expected:
    - `docs/exec-plans/active/` no longer looks abandoned after this close pass.
  - Commit intent:
    - ensure the next planning surface is explicit and discoverable
  - Commit plan:
    - Code commit draft:
      - none
    - Docs commit draft:
      - establish the next active planning artifact
  - Verification result:
    - 완료. follow-up active plan의 exact target filename을 `docs/exec-plans/active/2026-03-22-v2-0-discovery-and-spec.md`로 고정해 overview/state/roadmap/spec와 이 active plan에 모두 남겼다. 아직 파일 자체는 만들지 않았고, 그 생성 작업이 다음 planning entry point다.
  - Commit evidence:
    - Code:
      - none
    - Docs:
      - not committed in this session
  - Notes:
    - if this close plan itself remains the active planning artifact, say so and explain the trigger for splitting it

## Integration
- `docs/project/*` owns the user-facing project narrative; it should summarize but not replace milestone proof.
- `docs/product-specs/active/*` owns the current milestone source-of-truth; if `v1.4` is no longer active, that lifecycle decision must be visible there or in archive docs.
- completed exec plans remain the proof surface for what was actually verified; close docs should point to them rather than restating everything.
- 2026-03-20 settings work may be adjacent recent history without belonging to the `v1.4` requirements story; the docs must make that distinction explicit if chosen.

## Execution Progress Summary
- Completed tasks:
  - Task 1: `v1.4` close boundary fixed and 2026-03-20 settings work classified as post-close follow-up
  - Task 2: project docs and `v1.4` spec aligned to the close-complete lifecycle state
  - Task 3: next planning target fixed as `v2.0 discovery/spec`
- In-progress tasks:
  - none
- Open blockers:
  - none

**Ready for finish:** yes

## Finish Result
- Close path selected: close 완료 + follow-up milestone 필요
- Close decision:
  - `v1.4` close summary와 project-level narrative 정렬은 완료됐다.
  - `v1.4` archive는 successor milestone source-of-truth 부재 때문에 의도적으로 defer한다.
  - `docs/QUALITY_SCORE.md`와 `docs/exec-plans/tech-debt-tracker.md`는 저장소에 없어 추가 lifecycle update를 적용하지 않았다.
- Follow-up milestone:
  - `docs/exec-plans/active/2026-03-22-v2-0-discovery-and-spec.md`

## Finish Entry Criteria
- `v1.4` lifecycle state is explicit across project docs and product spec docs.
- The archive vs defer decision for `v1.4` is documented with reasons.
- The repository names one concrete next planning target.
- This active plan includes verification notes and finish handoff evidence.

## Handoff to Finish
- Verification evidence:
  - `rg -n "v1.4|close-ready|close complete|Next Step|다음 단계|settings|SIP|PBX|v2.0 discovery/spec" docs/project/overview.md docs/project/state.md docs/project/roadmap.md docs/product-specs/active/v1.4-core-call-stability.md` -> close-complete language, post-close settings mention, and exact next planning target all matched
  - `find docs/product-specs/archive/milestones -maxdepth 2 -type f | sort` -> no existing `v1.4` archive package, which supports the explicit archive-defer decision
  - `ls -la docs/exec-plans/active` -> current close-summary plan exists and the next target filename is documented even though the follow-up plan file has not yet been created
  - `git diff -- docs/project/overview.md docs/project/state.md docs/project/roadmap.md docs/product-specs/active/v1.4-core-call-stability.md docs/exec-plans/active/2026-03-22-v1-4-close-and-next-milestone.md` -> diff limited to close-summary and next-target documentation
- Commit list:
  - none
- Docs updated:
  - `docs/project/overview.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/product-specs/active/v1.4-core-call-stability.md`
  - `docs/exec-plans/active/2026-03-22-v1-4-close-and-next-milestone.md`
- Follow-up candidates:
  - create `docs/exec-plans/active/2026-03-22-v2-0-discovery-and-spec.md`
  - archive `v1.4` product-spec docs after the successor milestone source-of-truth exists

## Verification
- `rg -n "v1.4|close-ready|Next Step|다음 단계|settings|SIP|PBX" docs/project/overview.md docs/project/state.md docs/project/roadmap.md docs/product-specs/active/v1.4-core-call-stability.md`
  - Expected:
    - status docs and active spec tell a consistent current-story after edits
- `git diff -- docs/project/overview.md docs/project/state.md docs/project/roadmap.md docs/product-specs/active/v1.4-core-call-stability.md docs/product-specs/archive/milestones/v1.4 docs/exec-plans/active/2026-03-22-v1-4-close-and-next-milestone.md`
  - Expected:
    - the change set is limited to close-summary and next-planning artifacts

## Risks / Assumptions
- `v1.4` requirements are fully mapped and close-ready, but there is not yet a dedicated archive package for `v1.4`.
- 2026-03-20 settings work may represent post-milestone product polish rather than a new named milestone.
- The next milestone may need a discovery plan before a new product spec can be written; that is acceptable if the scope is explicit.
