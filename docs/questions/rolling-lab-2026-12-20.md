# One rolling lab story (Peleg 12-20 21:39)
His words: «תחליט אתה. אין סיבה ליצור אלף פעמים כל דבר ולחבר כל דבר. אפשר גם משימה אחת מתגלגלת ושהכל יהיה בflow טוב. תתכנן ותראה מה הכי טוב וריאלי לעשות».
Decision (Claude, with his mandate):
- The lab is one continuing story on the lab test cluster ("esxcluster test", 2 ESXi). Things are built once and reused by later chapters; nothing is torn down just to be rebuilt.
- MDS chapter: zoning for both hosts toward NetApp (lab MDS, VSAN 10/20) and toward PowerMax (MDS pair) is built once. The HBA-swap practice stays. No full teardown at the end of the MDS chapter.
- VMware chapter: uses the existing zoning. The mentor provides the LUNs (the array chapters come later). Datastore, grow, RDM, load, take out of service on those LUNs.
- PowerMax chapter: uses the existing PowerMax zoning. Builds host/IG, PG, SG, MV and one datastore; grow; Host I/O limit by calculation, with no load (2026-12-27); the path trace (from journey-1). PowerMax objects are removed at the end of the PowerMax chapter (it is production; nothing of ours stays).
- NetApp chapter: SVM, LIFs, volume, LUN, igroup; new zones only for the new LIFs. NetApp objects removed at the end of the NetApp chapter.
- The clean removal of the zoning (what was the MDS "clean removal" task) happens once, as the last lab step of the NetApp chapter, after both arrays are clean, with the before/after counts from MDS task 1.
- Merged: vmware-lab-6 into pmax-lab-1, journey-1 into pmax-lab-4, processes-1 into kupa-3, k8s-1 into ocp-lab-3. Removed: kupa-2 (connect-2 does the same).
