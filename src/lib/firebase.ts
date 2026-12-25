import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { doc, getDocFromServer, getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyBNajZDjLgPaVBx6FEmvoz3-DJM1Maq-mM",
  authDomain: "databasev1-ce8da.firebaseapp.com",
  projectId: "databasev1-ce8da",
  storageBucket: "databasev1-ce8da.firebasestorage.app",
  messagingSenderId: "474627437337",
  appId: "1:474627437337:web:aaf91d3b949bc3aab34b88",
  measurementId: "G-MCVVGP4XPW",
};

export const app =
  getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.warn("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<{
  offline: boolean;
  errorMessage?: string;
}> {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
    return { offline: false };
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("the client is offline")
    ) {
      console.warn("Please check your Firebase configuration.");
      return {
        offline: true,
        errorMessage: error.message,
      };
    }
    return {
      offline: false,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }
}
