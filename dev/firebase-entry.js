// Fuente de public/firebase.js. Para regenerarlo: npm run bundle
import { initializeApp } from 'firebase/app';
import {
  initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, browserPopupRedirectResolver,
  GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut,
} from 'firebase/auth';
import { getFirestore, doc, getDoc, setDoc, deleteDoc, deleteField } from 'firebase/firestore/lite';

export function connect(config, onUser) {
  const app = initializeApp(config);
  const auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
    popupRedirectResolver: browserPopupRedirectResolver,
  });
  auth.languageCode = 'es';
  const ref = () => doc(getFirestore(app), 'users', auth.currentUser.uid);
  const image = (id) => doc(getFirestore(app), 'users', auth.currentUser.uid, 'images', id);
  onAuthStateChanged(auth, onUser);
  return {
    login() {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      return signInWithPopup(auth, provider);
    },
    logout: () => signOut(auth),
    token: () => auth.currentUser.getIdToken(),
    async load() { return (await getDoc(ref())).data(); },
    async loadImage(id) { return (await getDoc(image(id))).data(); },
    saveImage: (id, data) => setDoc(image(id), data),
    deleteImage: (id) => deleteDoc(image(id)),
    // Escribe solo lo que ha cambiado; un chat a null se borra.
    save({ chats, ...rest }) {
      const entries = Object.entries(chats).map(([id, c]) => [id, c ?? deleteField()]);
      const done = Object.entries(chats).filter(([, c]) => !c?.pending);
      return setDoc(ref(), {
        ...rest,
        ...(entries.length ? { chats: Object.fromEntries(entries) } : {}),
        // Respuestas que ya se han recogido.
        ...(done.length ? { replies: Object.fromEntries(done.map(([id]) => [id, deleteField()])) } : {}),
        chat: deleteField(), // formato antiguo, de un solo chat
        updated: Date.now(),
      }, { merge: true });
    },
  };
}
