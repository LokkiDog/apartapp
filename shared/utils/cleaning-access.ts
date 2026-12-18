// A secondary specialist role must not extend a cleaner's assignment scope.
export function isLinenSpecialist(roles: readonly string[]) {
  return roles.includes('specialist') && !roles.includes('cleaner')
}

export function canViewAllCleanings(roles: readonly string[]) {
  return roles.includes('administrator') || isLinenSpecialist(roles)
}
