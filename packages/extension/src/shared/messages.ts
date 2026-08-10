import type { PasswordPolicy } from './passwordPolicy';
export type UpspaMode = 'login' | 'register' | 'change-password';
export type ContentFillRequest =
  | {
      type: 'UPSPA_FILL_REGISTER';
      payload: {
        accountId: string;
        passwordForLs: string;
      };
    }
  | {
      type: 'UPSPA_FILL_LOGIN';
      payload: {
        accountId: string;
        passwordForLs: string;
      };
    }
  | {
      type: 'UPSPA_FILL_PASSWORD_CHANGE';
      payload: {
        accountId?: string;
        oldPasswordForLs: string;
        newPasswordForLs: string;
      };
    }
  | {
      type: 'UPSPA_EXTRACT_PASSWORD_POLICY';
    };
export type ContentFillResponse =
  | {
      ok: true;
      filled: {
        username: boolean;
        passwords: number;
      };
    }
  | {
      ok: false;
      error: string;
    };
export type PasswordPolicyExtractionResponse =
  | {
      ok: true;
      policyHints: Partial<PasswordPolicy>;
      evidence: string[];
    }
  | {
      ok: false;
      error: string;
    };
