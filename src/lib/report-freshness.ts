type ReportFreshness<Dataset extends string> = {
  takenAt: string;
  collectedAt?: Partial<Record<Dataset, string>>;
};

/** Version 1 snapshots without dataset dates used a single report-wide timestamp. */
export function reportTakenAt<Dataset extends string>(snapshot: ReportFreshness<Dataset> | null, dataset?: Dataset): string | null {
  if (!snapshot) return null;
  return dataset && snapshot.collectedAt ? snapshot.collectedAt[dataset] ?? null : snapshot.takenAt;
}

/** Carry dates forward for retained datasets. Only a successful collection advances its date. */
export function datasetCollectionTimes<Dataset extends string>(
  previous: ReportFreshness<Dataset> | null,
  legacyData: Record<Dataset, boolean>,
  succeeded: ReadonlySet<Dataset>,
  takenAt: string
): Partial<Record<Dataset, string>> {
  const collectedAt: Partial<Record<Dataset, string>> = { ...previous?.collectedAt };
  if (previous && !previous.collectedAt) {
    for (const dataset of Object.keys(legacyData) as Dataset[]) {
      if (legacyData[dataset]) collectedAt[dataset] = previous.takenAt;
    }
  }
  for (const dataset of succeeded) collectedAt[dataset] = takenAt;
  return collectedAt;
}
