export const BOOTSTRAP_ADMIN_EMAILS: ReadonlyArray<string> = [
  'rahul.mathumal211@gmail.com',
];

export function isBootstrapAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return BOOTSTRAP_ADMIN_EMAILS.includes(email.trim().toLowerCase());
}
