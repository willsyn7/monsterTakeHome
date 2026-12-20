import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { firebaseApiKey } from './firebase-config.generated';

const firebaseApp = initializeApp({
  apiKey: firebaseApiKey,
  authDomain: 'takehomemonster-33447.firebaseapp.com',
  projectId: 'takehomemonster-33447',
  storageBucket: 'takehomemonster-33447.firebasestorage.app',
  messagingSenderId: '542135749134',
  appId: '1:542135749134:web:fbaae9d5a2483d9d908a5f',
  measurementId: 'G-ZN35GR1QBX',
});

export const auth = getAuth(firebaseApp);
