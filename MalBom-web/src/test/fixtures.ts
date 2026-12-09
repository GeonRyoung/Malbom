import type {
  AcceptedResponse,
  OrgContext,
  CurrentPolicies,
  LoginResponse,
  PracticeSession,
  User,
} from '../api/types.ts'

const NOW = '2026-01-01T00:00:00.000Z'

export const user: User = {
  id: 'user-1',
  email: 'seoa@example.com',
  displayName: '서아',
  role: 'member',
  emailVerified: true,
  preferences: { largeText: false, highContrast: false, reducedMotion: false },
  policyConsentRequired: false,
  createdAt: NOW,
  updatedAt: NOW,
  revision: 1,
}

export const loginResponse: LoginResponse = {
  user,
  csrfToken: 'csrf-after-login',
  sessionExpiresAt: '2026-01-01T01:00:00.000Z',
  absoluteExpiresAt: '2026-01-02T00:00:00.000Z',
}

export const policies: CurrentPolicies = {
  terms: { version: 'terms-v3', documentUrl: 'https://example.com/terms', effectiveAt: NOW },
  privacy: { version: 'privacy-v2', documentUrl: 'https://example.com/privacy', effectiveAt: NOW },
}

export const accepted: AcceptedResponse = { status: 'accepted', message: '요청을 접수했어요.' }

export const session: PracticeSession = {
  id: 'session-1',
  content: {
    contentId: 'content-1',
    contentRevision: 1,
    categoryId: 'category-1',
    kind: 'word',
    difficulty: 'beginner',
    practiceText: '국물',
    pronunciationText: '궁물',
    guideSteps: [{ order: 1, image: null, instruction: '입술을 다물었다가 열어요.' }],
  },
  status: 'in_progress',
  attemptCount: 0,
  totalPracticeDurationMs: 0,
  createdAt: NOW,
  expiresAt: '2026-01-01T01:00:00.000Z',
  finishedAt: null,
  revision: 1,
}

/** 기관에도 가족에도 속하지 않은 계정(기관 코드로 가입해야 하는 상태) */
export const emptyContext: OrgContext = { memberships: [], familyLearners: [] }

/** 기관에 소속된 치료사 */
export const therapistContext: OrgContext = {
  memberships: [
    {
      institutionId: 'institution-1',
      name: '햇살 언어재활센터',
      role: 'therapist',
      canManage: true,
    },
  ],
  familyLearners: [],
}

/** 이용자가 연결된 보호자 */
export const guardianContext: OrgContext = {
  memberships: [],
  familyLearners: [
    {
      learnerId: 'learner-1',
      institutionId: 'institution-1',
      alias: '서아',
      learnerType: 'child',
      status: 'active',
    },
  ],
}
