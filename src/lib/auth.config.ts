import type { NextAuthConfig } from 'next-auth'
import type { UserRole } from '@prisma/client'

/**
 * Edge-safe auth configuration shared by the middleware and the full auth
 * instance. It must NOT import Prisma, bcrypt, or any Node-only module, since
 * the middleware runs in the Edge Runtime. The Credentials provider (which does
 * use those) is added only in `auth.ts`.
 */
export const authConfig = {
  trustHost: true,
  session: { strategy: 'jwt' },
  pages: {
    signIn: '/login',
  },
  providers: [],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.companyId = user.companyId
        token.companyName = user.companyName
        token.role = user.role
      }
      return token
    },
    session({ session, token }) {
      // The user id (JWT subject, set by Auth.js at sign-in). The authorization
      // layer reads ONLY this and reloads everything else from the database.
      session.user.id = token.sub ?? ''
      session.user.companyId = token.companyId as string
      session.user.companyName = token.companyName as string
      session.user.role = token.role as UserRole
      return session
    },
  },
} satisfies NextAuthConfig
