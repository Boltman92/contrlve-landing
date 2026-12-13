/**
 * Who may do what in /admin. Pure, so the middleware, every page that changes
 * data and the tests all share one rule.
 *
 * Admins may do everything. Managers may view links, presets and link stats,
 * and create links and presets; they cannot edit or delete anything, and they
 * never see the event pages or the site statistics.
 */

export type Role = "admin" | "manager";

export const ROLES: readonly Role[] = ["admin", "manager"];

export function isRole(value: unknown): value is Role {
  return value === "admin" || value === "manager";
}

export const ACTIONS = [
  "links.view",
  "links.create",
  "links.edit",
  "links.delete",
  "presets.view",
  "presets.create",
  "presets.edit",
  "presets.delete",
  "linkStats.view",
  /** /admin/stats and its CSV export. */
  "stats.view",
  /** /admin/events. */
  "events.manage",
  /** Anything under /admin that no rule names: default deny for managers. */
  "admin.full",
] as const;

export type Action = (typeof ACTIONS)[number];

const MANAGER_ACTIONS: ReadonlySet<Action> = new Set<Action>([
  "links.view",
  "links.create",
  "presets.view",
  "presets.create",
  "linkStats.view",
]);

export function can(role: Role | null | undefined, action: Action): boolean {
  if (role === "admin") return true;
  if (role === "manager") return MANAGER_ACTIONS.has(action);
  return false;
}

/**
 * The action a request needs, or null when any signed-in role may make it.
 * Unlisted paths come back as "admin.full", so a page added later is closed to
 * managers until someone opens it on purpose.
 */
export function requiredAction(pathname: string, method: string): Action | null {
  const segments = pathname.split("/").filter(Boolean);
  const post = method.toUpperCase() === "POST";

  if (segments[0] !== "admin") return "admin.full";
  const [, section, id, leaf, ...rest] = segments;

  switch (section) {
    case "logout":
      return segments.length === 2 ? null : "admin.full";

    case "links":
      if (segments.length === 2) return "links.view";
      if (segments.length === 3 && id === "new") return "links.create";
      return "admin.full";

    // /admin/link/<code>[/created|/edit|/delete]. The code comes first, so a
    // link whose code is "edit" or "new" is still read as a code.
    case "link":
      if (!id || rest.length > 0) return "admin.full";
      if (leaf === undefined) return "linkStats.view";
      if (leaf === "created") return "linkStats.view";
      if (leaf === "edit") return "links.edit";
      if (leaf === "delete") return "links.delete";
      return "admin.full";

    case "presets":
      if (segments.length === 2) return post ? "presets.create" : "presets.view";
      if (id && rest.length === 0) {
        if (leaf === "edit") return "presets.edit";
        if (leaf === "delete") return "presets.delete";
      }
      return "admin.full";

    case "stats":
    case "stats.csv":
      return "stats.view";

    case "events":
      return "events.manage";

    default:
      return "admin.full";
  }
}
