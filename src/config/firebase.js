import { initializeApp, getApps } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

const isProductionBrowser =
    typeof window !== 'undefined' &&
    !['localhost', '127.0.0.1'].includes(window.location.hostname);

const firebaseConfig = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: isProductionBrowser
        ? window.location.host
        : import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
    measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
};

export const isFirebaseConfigured = Boolean(
    firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId
);

let auth = null;
let db = null;
let googleProvider = null;

if (isFirebaseConfigured) {
    try {
        const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
        auth = getAuth(app);
        db = getFirestore(app);
        googleProvider = new GoogleAuthProvider();
        googleProvider.setCustomParameters({ prompt: 'select_account' });
    } catch (error) {
        console.error('Erro ao inicializar o Firebase:', error);
    }
} else {
    console.warn(
        'Firebase não configurado: verifique se o arquivo .env está dentro da pasta rosy-app/ com as variáveis VITE_FIREBASE_*.'
    );
}

export { auth, db, googleProvider };
export const firebaseProjectId = firebaseConfig.projectId || '';
export const appId = typeof window !== 'undefined' && window.__app_id ? window.__app_id : 'rosy-cabeleireira-app';

/**
 * Checks whether an email matches the comma-separated VITE_ADMIN_EMAIL allowlist.
 */
export const isAuthorizedAdminEmail = (email, fallbackEmail = '') => {
    if (!email) return false;
    const rawEmails = import.meta.env.VITE_ADMIN_EMAIL || fallbackEmail || '';
    const allowedEmails = rawEmails
        .replace(/['"]/g, '')
        .split(',')
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
    return allowedEmails.includes(email.trim().toLowerCase());
};
