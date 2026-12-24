# FAFF-946 — parked (needs-human)
Root cause: human-reserved re-slice (topology, L4-only at L3).
The operator resolved the interlock Punt (option 3: judge-aware infosec floor, not a floor removal)
and explicitly reserved the re-slice into 2 independent tickets ("I'll re-slice"). Folding option 3 is
an architectural rewrite (faff-prep Path 1 → human) and the split is a topology decision prep cannot
make at L3 (re-slice-handoff is L4-only). blockedBy FAFF-945 is Done (satisfied).
This is the 3rd L3 encounter of the same block (05:45, 07:57, now). No prep re-dispatch: it would
reproduce the identical park and post a duplicate comment. Unpark: operator re-slices FAFF-946 into
(1) durable judgement trail + (2) judge-aware infosec floor, then /faff-prep the pair.
