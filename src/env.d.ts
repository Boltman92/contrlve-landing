declare namespace App {
  interface Locals {
    /** Set by the middleware on every guarded /admin request. */
    role?: import("./lib/permissions").Role;
  }
}
