# Possible content errors found while humanizing the text (2026-12-29)

Found while reading, not checked against vendor documents, and not changed.

## Contradictions inside the course
- `mds-concepts`, recap and self-check 1: activate builds the active zoneset from "כל ה-full". The chapter body says from the chosen zoneset.
- `mds-intro`, recap: a supervisor failure does not stop traffic, with no condition. The body limits it to directors with two supervisors.
- `powerflex-ops`, self-check 2: a second SDS failure during IMM is "אובדן דאטה". `pflex-internals` and the mentor answer of powerflex-ops-2 say the data is unavailable until an SDS returns.
- `pmax-lab`: the decoded masking view shows 2 volumes (40GB), but task 1 builds one 20GB volume. It says the Host LUN Address is the same in every row. The opening box promises a second device and a second SG that the tasks don't create.
- `pmax-vmware`, path math: a director that falls takes "את כל הנתיבים של ה-fabric". If the whole PG is on one director, both fabrics fall, as `pmax-perf` says.
- `ontap-ops`: a 6TB volume with a 4TB LUN, then "add lun2 to lun4 the same way", which does not fit. The mentor answer of ex-ontap-1 allows a volume smaller than its LUNs.
- `ocp-trouble`: the opening says the decision tree is at the end. It is at the start.
- `trident`: places the task "מה ה-MCO כתב לנודים שלנו" in OpenShift 1. It is in this chapter.
- `databases`, self-check 2: mark Oracle RDMs perennially reserved. The chapter says Oracle does not need it. The recap says "raw כפול" where the Mongo example is 6x.
- `connect`: "כל חמש המערכות" in the exercise, four in the task.
- `journey` and `connect` place the cost of a non-optimized path differently (fabric or array).
- `ocp-exam`: "לא הושלם בזמן" as a fail criterion, with no time given.

## Worth checking against a source
- `fc-phys`: 32G gives 3,200MB/s mainly because the line rate is about 28Gb/s, not only because of encoding and headers.
- `performance`, mentor answer 1: "400MB/s (≈391MiB/s)" mixes units.
- `protection`: erasure coding is not always better than mirroring in capacity (2+2 is 50%).
- `ocp-storage`: newer Kubernetes may allow a clone into another StorageClass.
