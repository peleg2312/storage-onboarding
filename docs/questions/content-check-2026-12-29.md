# Content errors found while humanizing the text (2026-12-29)

All fixed in 1.22.0. Each line says what the course says now.

## Contradictions inside the course
- `mds-concepts` (analogy, recap, self-check 1): activate builds the active zoneset from the zoneset you chose, including other people's edits in it. A zone that is not in the zoneset does not take effect.
- `mds-intro`, recap: losing a supervisor does not stop traffic on a director with two supervisors.
- `powerflex-ops`, self-check 2: a second SDS failure during IMM makes the data that lives on both unavailable until one returns. It is lost only if the disks are lost too. Source: Dell, "PowerFlex maintenance modes" (Info Hub).
- `pmax-lab`: the masking view example has the one 20GB volume of task 1. The Host LUN Address is the same per volume, on all paths and hosts. The opening box lists what the tasks really do.
- `pmax-vmware`: a PG on one director loses all paths, in both fabrics, when it falls.
- `ontap-ops`: the volume in the example is 18TB, for 4 LUNs of 4TB. Mentor answer of ontap-1: `used` can be smaller than the sum of the LUNs; the volume itself is larger than the sum.
- `ocp-trouble`: the decision tree is at the start of the chapter.
- `trident`: the MCO task is at the end of this chapter.
- `databases`: marking Oracle RDMs perennially reserved depends on the local procedure. The recap says copies multiply (3 x 2 = 6).
- `connect`: four systems, named.
- `journey`: a non-optimized path adds time inside the array, as `connect` says.
- `ocp-exam`: the time criterion is removed, because no time is defined.

## Checked against a source
- `fc-phys`: 32G runs at about 28Gb/s (28.05 GBaud); encoding, FEC, headers and control come off that. 32GFC encoding is 256b/257b. Source: Wikipedia, "Fibre Channel".
- `performance`, mentor answer 1: 400MB/s with 16KB, about 410MB/s (391MiB/s) with 16KiB.
- `protection`: erasure coding survives two failures and has more usable space than mirroring in wide layouts; 2+2 is 50%.
- `ocp-storage`: a clone needs the same namespace and CSI driver; the StorageClass may differ. Source: Kubernetes docs, "CSI Volume Cloning".

## Answered by Peleg
- `paas` and `sanset`: Claude in PaaS is connected to SANset, and both diagrams show it (1.22.1).
