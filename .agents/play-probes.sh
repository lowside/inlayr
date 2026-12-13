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
exit $fail
