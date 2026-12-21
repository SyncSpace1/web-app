/** Friends go by their first name wherever they are listed. */
export const firstName = (name: string | null | undefined): string => (name ?? "").trim().split(/\s+/)[0];
