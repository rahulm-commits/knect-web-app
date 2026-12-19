import {
  arrayRemove,
  arrayUnion,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { MessageAccessGrantRecord, MessageAccessStatus } from '../types';

export function messageAccessGrantId(ownerUid: string, viewerUid: string): string {
  return `${ownerUid}__${viewerUid}`;
}

export async function requestMessageAccess(
  ownerUid: string,
  viewerUid: string,
  existingGrant?: MessageAccessGrantRecord | null,
  note = ''
): Promise<void> {
  if (!ownerUid || !viewerUid || ownerUid === viewerUid) {
    throw new Error('Invalid account selected for message access request.');
  }
  const grantId = messageAccessGrantId(ownerUid, viewerUid);
  const cleanNote = note.trim().slice(0, 160);
  const ref = doc(db, 'messageAccessGrants', grantId);

  try {
    if (!existingGrant) {
      await setDoc(ref, {
        ownerUid,
        viewerUid,
        status: 'pending',
        ...(cleanNote ? { note: cleanNote } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    if (existingGrant.status === 'declined' || existingGrant.status === 'revoked') {
      await updateDoc(ref, {
        status: 'pending',
        note: cleanNote,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `messageAccessGrants/${grantId}`);
  }
}

export async function grantMessageAccess(
  ownerUid: string,
  viewerUid: string,
  existingGrant?: MessageAccessGrantRecord | null
): Promise<void> {
  if (!ownerUid || !viewerUid || ownerUid === viewerUid) {
    throw new Error('Invalid viewer selected for message access.');
  }
  const grantId = messageAccessGrantId(ownerUid, viewerUid);
  const grantRef = doc(db, 'messageAccessGrants', grantId);
  const indexRef = doc(db, 'messageAccessViewerIndex', viewerUid);

  try {
    const batch = writeBatch(db);
    if (!existingGrant) {
      batch.set(grantRef, {
        ownerUid,
        viewerUid,
        status: 'granted',
        createdAt: serverTimestamp(),
        grantedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(grantRef, {
        status: 'granted',
        grantedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(
      indexRef,
      {
        uid: viewerUid,
        ownerUids: arrayUnion(ownerUid),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `messageAccessGrants/${grantId}`);
  }
}

export async function declineMessageAccess(
  ownerUid: string,
  viewerUid: string
): Promise<void> {
  if (!ownerUid || !viewerUid) return;
  const grantId = messageAccessGrantId(ownerUid, viewerUid);
  try {
    await updateDoc(doc(db, 'messageAccessGrants', grantId), {
      status: 'declined',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `messageAccessGrants/${grantId}`);
  }
}

export async function revokeMessageAccess(
  ownerUid: string,
  viewerUid: string,
  currentStatus?: MessageAccessStatus
): Promise<void> {
  if (!ownerUid || !viewerUid) return;
  const grantId = messageAccessGrantId(ownerUid, viewerUid);
  const grantRef = doc(db, 'messageAccessGrants', grantId);

  try {
    const batch = writeBatch(db);
    batch.update(grantRef, {
      status: 'revoked',
      revokedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (currentStatus === 'granted') {
      batch.set(
        doc(db, 'messageAccessViewerIndex', viewerUid),
        {
          uid: viewerUid,
          ownerUids: arrayRemove(ownerUid),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `messageAccessGrants/${grantId}`);
  }
}
