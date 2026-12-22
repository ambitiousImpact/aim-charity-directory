// When GitHub will switch the nightly update off, and the warning that goes to Slack before it does (pure, no network).
// In a public repository, GitHub disables scheduled workflows after 60 days with no repository activity.

export const LIMIT_DAYS = 60;
// Several goes, so that one skipped night or one missed message doesn't matter.
export const WARN_ON_DAYS = [45, 50, 55, 58];

const DAY = 86_400_000;
const midnight = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

// Counted in calendar days (UTC), so the nightly run sees each number once however late GitHub starts it.
export function switchOffStatus(lastChange, now = new Date()) {
  const last = new Date(lastChange);
  if (Number.isNaN(last.getTime())) throw new Error(`Not a date: ${lastChange}`);
  const idleDays = Math.round((midnight(now) - midnight(last)) / DAY);
  return { idleDays, warn: WARN_ON_DAYS.includes(idleDays), switchOff: new Date(midnight(last) + LIMIT_DAYS * DAY) };
}

export function formatWarning({ idleDays, switchOff }, repoUrl) {
  const date = switchOff.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  return [
    `:warning: *The charity directory will stop updating around ${date}, unless someone does this quick job.*`,
    `GitHub switches off nightly jobs when nobody has changed the code for ${LIMIT_DAYS} days, and it's been ${idleDays}. The directory would stay on the website, but new charities and edits in Airtable would stop showing up.`,
    `*If AIM still uses the directory:* <${repoUrl}/edit/main/README.md|open this page>, change the date in the "Last checked" line near the top, and press "Commit changes". If the page won't let you, you're not in AIM's GitHub organisation: please pass this message to AIM's operations team.`,
    `*If it has already stopped:* <${repoUrl}/actions/workflows/build.yml|open this page> and press "Enable workflow".`,
  ].join('\n\n');
}
