import { mock } from "node:test";
import { getMockSessionUser, setMockSessionUser } from "@/test/mock-auth-state.ts";

export { setMockSessionUser };

export function installAuthMock() {
  mock.module("@/auth", {
    namedExports: {
      auth: async () => {
        const user = getMockSessionUser();
        return user ? { user } : null;
      },
    },
  });
}

export async function importWithAuthMock<T>(specifier: string): Promise<T> {
  installAuthMock();
  return (await import(specifier)) as T;
}
