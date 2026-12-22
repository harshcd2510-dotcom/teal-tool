let sessionUser: { id: string } | null = null;

export function setMockSessionUser(user: { id: string } | null) {
  sessionUser = user;
}

export function getMockSessionUser() {
  return sessionUser;
}
