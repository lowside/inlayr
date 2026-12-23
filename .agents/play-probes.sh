#!/usr/bin/env bash
# Probes for .agents/play-profile.md. Each must fail if its entry stops matching.
set -u
cd "$(dirname "$0")/.."
fail=0
check() { if eval "$2" >/dev/null 2>&1; then printf 'ok   %s\n' "$1"; else printf 'FAIL %s\n' "$1"; fail=1; fi; }
check 'ADR-0002 inward semantics'      "grep -q 'intersect' src/core/geometry.ts"
check 'ADR-0011 no seat allowance'     "grep -q 'no seat allowance' docs/specs/0002-pocket-export.md"
check 'per-group body policy'          "grep -q 'one body per visible, non-zero-depth group' README.md"
check 'draft preview documented'       "grep -q 'Draft preview' README.md"
check 'undo scope documented'          "grep -q 'Undo for boolean results' docs/roadmap.md"
check 'all-groups default documented'  "grep -q 'All groups' README.md"
check 'id model'                       "grep -q 'id=\"model\"' src/app/main.ts"
check 'id svg'                         "grep -q 'id=\"svg\"' src/app/main.ts"
check 'id view'                        "grep -q 'id=\"view\"' src/app/main.ts"
check 'id faces'                       "grep -q 'id=\"faces\"' src/app/main.ts"
check 'id groups'                      "grep -q 'id=\"groups\"' src/app/main.ts"
check 'id x'                           "grep -q 'id=\"x\"' src/app/main.ts"
check 'id draft'                       "grep -q 'id=\"draft\"' src/app/main.ts"
check 'id byColor'                     "grep -q 'id=\"byColor\"' src/app/main.ts"
check 'id addText'                     "grep -q 'id=\"addText\"' src/app/main.ts"
check 'id export3mf'                   "grep -q 'id=\"export3mf\"' src/app/main.ts"
check 'id save'                        "grep -q 'id=\"save\"' src/app/main.ts"
check 'id status'                      "grep -q 'id=\"status\"' src/app/main.ts"
check 'spec 0007 exists'               "test -f docs/specs/0007-view-cube.md"
check 'spec 0008 exists'               "test -f docs/specs/0008-handles.md"
# Dialog and welcome ids the play profile names. `#helpExample` was documented in
# the profile for a while before it was probed here.
check 'id helpExample'                 "grep -q 'id=\"helpExample\"' src/app/main.ts"
check 'id welcomeExample'              "grep -q 'id=\"welcomeExample\"' src/app/main.ts"
check 'id welcomeHelp'                 "grep -q 'id=\"welcomeHelp\"' src/app/main.ts"
check 'id welcomeDismiss'              "grep -q 'id=\"welcomeDismiss\"' src/app/main.ts"
check 'id openPrivacy'                 "grep -q 'id=\"openPrivacy\"' src/app/main.ts"
check 'id viewResult'                  "grep -q 'id=\"viewResult\"' src/app/main.ts"
check 'result-view toggle text'        "grep -q 'Edit placement' src/app/main.ts"
check 'Help documents saving'          "grep -q 'Save project…</strong> writes one' src/app/main.ts"
check 'digit keys match card numbers'  "grep -q '(Number(event.key) + 9) % 10' src/app/main.ts"
# The three shortcut strings the README and Help both claim; a reword in one
# place without the other is exactly the drift the audit found.
check 'shortcut: group card numbers'   "grep -q 'Toggle group visibility by its card number' src/app/main.ts && grep -q 'Toggle group visibility by its card number' README.md"
check 'shortcut: paste + mirror X'     "grep -q 'Paste + Mirror X' README.md && grep -q 'Paste + Mirror X' src/app/main.ts"
check 'shortcut: ignored while typing' "grep -q 'Shortcuts are ignored while you are typing in a field' src/app/main.ts"
check 'CONTRIBUTING exists'            "test -f CONTRIBUTING.md"
# Spec 0042: signed counts, direction dropdown removed, Include checkbox, project v12.
check 'spec 0042 exists'               "test -f docs/specs/0042-depth-direction-scope.md"
check 'direction dropdown removed'     "! grep -q 'class=\"direction\"' src/app/group-rows.ts"
check 'no window.prompt for naming'    "! grep -q 'window.prompt' src/app/main.ts"
check 'Include in export checkbox'     "grep -q 'class=\"include\"' src/app/group-rows.ts"
check 'restoredDepth in Group type'    "grep -q 'restoredDepth' src/core/groups.ts"
check 'project version 12'            "grep -q 'PROJECT_VERSION = 12' src/core/project.ts"
check 'signedCountText exported'       "grep -q 'export function signedCountText' src/core/depth-form.ts"
check 'scope radio above placement grid' "sed -n '/id=\"transform\"/,/\\/section/p' src/app/main.ts | grep -n 'name=\"scope\"\|class=\"grid\"' | head -2 | head -1 | grep -q 'name=\"scope\"'"
check 'depthSwatch in group rows'      "grep -q 'depthSwatch' src/app/group-rows.ts"
exit $fail
