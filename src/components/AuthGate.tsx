import React, { useEffect, useRef, useState } from 'react';
import { User, signInWithPopup } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Camera, Check, Loader2, Radio, Heart, MessageCircle, Sparkles, ArrowRight } from 'lucide-react';
import {
  auth,
  compressImageFileToDataUrl,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { PORTRAIT_ASSETS } from '../lib/communityCatalog';
import { PublicProfile, SocialPlatform } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthGateProps {
  firebaseUser: User | null;
  needsOnboarding: boolean;
  onProfileCreated: (profile: PublicProfile) => void;
}

const INTEREST_OPTIONS = [
  'Live Debates',
  'Music Prod',
  'Photography',
  'Gaming',
  'Cinema',
  'Travel',
  'Coffee',
  'Co-working',
  'Art',
  'Fitness',
];

export const AuthGate: React.FC<AuthGateProps> = ({
  firebaseUser,
  needsOnboarding,
  onProfileCreated,
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState(
    firebaseUser?.displayName?.slice(0, 60) || ''
  );
  const [username, setUsername] = useState(
    (firebaseUser?.email?.split('@')[0] || 'member')
      .replace(/[^a-zA-Z0-9_]/g, '')
      .slice(0, 24) || 'member'
  );
  const [age, setAge] = useState(21);
  const [location, setLocation] = useState('');
  const [bio, setBio] = useState('');
  const [socialPlatform, setSocialPlatform] = useState<SocialPlatform>('instagram');
  const [socialHandle, setSocialHandle] = useState('');
  const [photoUrl, setPhotoUrl] = useState(
    firebaseUser?.photoURL || PORTRAIT_ASSETS[0]
  );
  const [interests, setInterests] = useState<string[]>(['Live Debates', 'Music Prod']);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const uploadingPreviewRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (uploadingPreviewRef.current) {
        URL.revokeObjectURL(uploadingPreviewRef.current);
        uploadingPreviewRef.current = null;
      }
    };
  }, []);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in could not be completed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const prevUrl = photoUrl;
    const previewUrl = URL.createObjectURL(file);
    if (uploadingPreviewRef.current) {
      URL.revokeObjectURL(uploadingPreviewRef.current);
    }
    uploadingPreviewRef.current = previewUrl;
    setPhotoUrl(previewUrl);
    setUploadingPhoto(true);
    setAuthError(null);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setPhotoUrl(compressed);
    } catch {
      setPhotoUrl(prevUrl);
      setAuthError('Could not process that image file.');
    } finally {
      if (uploadingPreviewRef.current === previewUrl) {
        uploadingPreviewRef.current = null;
      }
      URL.revokeObjectURL(previewUrl);
      setUploadingPhoto(false);
    }
  };

  const toggleInterest = (item: string) => {
    setInterests((prev) =>
      prev.includes(item)
        ? prev.filter((x) => x !== item)
        : prev.length < 8
          ? [...prev, item]
          : prev
    );
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const cleanName = displayName.trim().slice(0, 60);
    const cleanUsername =
      username.trim().replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 32) || 'user';
    if (cleanName.length < 1 || cleanUsername.length < 2) {
      setAuthError('Please enter your display name and a username (at least 2 characters).');
      return;
    }
    const clampedAge = Math.round(Math.min(99, Math.max(18, Number(age) || 21)));

    setSaving(true);
    setAuthError(null);

    try {
      const privatePath = `usersPrivate/${firebaseUser.uid}`;
      const privateRef = doc(db, 'usersPrivate', firebaseUser.uid);
      try {
        const existingPrivate = await getDoc(privateRef);
        if (!existingPrivate.exists()) {
          await setDoc(privateRef, {
            uid: firebaseUser.uid,
            email: (firebaseUser.email || 'user@example.com').slice(0, 254),
            coins: 5,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, privatePath);
      }

      const publicPath = `publicProfiles/${firebaseUser.uid}`;
      const publicRef = doc(db, 'publicProfiles', firebaseUser.uid);
      const newProfile: PublicProfile = {
        uid: firebaseUser.uid,
        displayName: cleanName,
        username: cleanUsername,
        age: clampedAge,
        location: location.trim().slice(0, 80),
        bio: bio.trim().slice(0, 300),
        socialHandle: socialHandle.trim().slice(0, 50),
        socialPlatform: socialHandle.trim() ? socialPlatform : 'none',
        photoUrl: photoUrl || PORTRAIT_ASSETS[0],
        photos: [photoUrl || PORTRAIT_ASSETS[0]],
        interests,
        isDiscoverable: true,
        isBoosted: false,
      };

      try {
        const existingPublic = await getDoc(publicRef);
        if (!existingPublic.exists()) {
          await setDoc(publicRef, {
            ...newProfile,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, publicPath);
      }

      onProfileCreated(newProfile);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to create profile.');
    } finally {
      setSaving(false);
    }
  };

  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-[#0B0C10] text-zinc-100 flex items-center justify-center p-4 lg:p-10">
        <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-between bg-[#13151C] border border-white/10 rounded-3xl p-8 lg:p-10">
            <div className="space-y-6">
              <div className="flex items-center justify-between gap-3">
                <span className="font-display text-3xl font-extrabold italic tracking-tight text-white">
                  knect
                </span>
                <div className="flex items-center gap-3">
                  <span className="hidden sm:inline text-xs text-zinc-400">Live Social Discovery</span>
                  <PWAInstallButton variant="compact" />
                </div>
              </div>

              <div className="space-y-4 pt-4">
                <h1 className="font-display text-4xl lg:text-5xl font-bold tracking-tight text-white leading-[1.08] text-balance">
                  Meet new people, react first, and jump into live rooms.
                </h1>
                <p className="text-base text-zinc-400 leading-relaxed max-w-xl">
                  Swipe through people nearby or worldwide, send photo reactions before even adding, message friends in real time, and host video, audio, or full screen-sharing lives.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4">
                <div className="p-4 rounded-2xl bg-[#1A1D26] space-y-1.5">
                  <Heart className="w-5 h-5 text-amber-300" />
                  <p className="text-sm font-semibold text-white">Photo Reactions</p>
                  <p className="text-xs text-zinc-400">Reply directly to photos before matching</p>
                </div>
                <div className="p-4 rounded-2xl bg-[#1A1D26] space-y-1.5">
                  <MessageCircle className="w-5 h-5 text-violet-400" />
                  <p className="text-sm font-semibold text-white">Instant Chat</p>
                  <p className="text-xs text-zinc-400">Text, photos, and 1-on-1 calls with friends</p>
                </div>
                <div className="p-4 rounded-2xl bg-[#1A1D26] space-y-1.5">
                  <Radio className="w-5 h-5 text-rose-400" />
                  <p className="text-sm font-semibold text-white">Live & Screen Share</p>
                  <p className="text-xs text-zinc-400">Multi-user video, voice, and tab audio</p>
                </div>
              </div>
            </div>

            <div className="pt-8 space-y-4">
              {authError && (
                <p className="text-sm text-rose-400 mb-3">{authError}</p>
              )}
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={signingIn}
                className="w-full sm:w-auto min-h-[48px] px-7 py-3 rounded-full bg-white text-zinc-950 font-semibold text-sm flex items-center justify-center gap-3 hover:bg-zinc-200 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <span>{signingIn ? 'Connecting account...' : 'Continue with Google'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <PWAInstallButton variant="row" hideWhenInstalled />
            </div>
          </div>

          <div className="lg:col-span-5 grid grid-cols-2 gap-3">
            <div className="relative rounded-3xl overflow-hidden bg-[#181A22] aspect-[3/4]">
              <img
                src={PORTRAIT_ASSETS[0]}
                alt="Community member portrait"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <div className="absolute bottom-3 left-3 right-3">
                <p className="text-sm font-semibold text-white">Richa, 20</p>
                <p className="text-xs text-zinc-300">Bengaluru · Swipe & React</p>
              </div>
            </div>
            <div className="relative rounded-3xl overflow-hidden bg-[#181A22] aspect-[3/4]">
              <img
                src={PORTRAIT_ASSETS[2]}
                alt="Live room creator"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <div className="absolute bottom-3 left-3 right-3">
                <p className="text-sm font-semibold text-white">Hana, 21</p>
                <p className="text-xs text-zinc-300">Seoul · Live Audio & Share</p>
              </div>
            </div>
            <div className="relative rounded-3xl overflow-hidden bg-[#181A22] aspect-[3/4]">
              <img
                src={PORTRAIT_ASSETS[1]}
                alt="Community member outdoors"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <div className="absolute bottom-3 left-3 right-3">
                <p className="text-sm font-semibold text-white">Lucas, 22</p>
                <p className="text-xs text-zinc-300">London · Debates Live</p>
              </div>
            </div>
            <div className="relative rounded-3xl overflow-hidden bg-[#181A22] aspect-[3/4]">
              <img
                src={PORTRAIT_ASSETS[3]}
                alt="Music creator in studio"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <div className="absolute bottom-3 left-3 right-3">
                <p className="text-sm font-semibold text-white">Malik, 23</p>
                <p className="text-xs text-zinc-300">Toronto · Guitar & Mic</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (needsOnboarding) {
    return (
      <div className="min-h-screen bg-[#0B0C10] text-zinc-100 flex items-center justify-center p-4 lg:p-8">
        <form
          onSubmit={handleCompleteOnboarding}
          className="max-w-xl w-full bg-[#13151C] border border-white/10 rounded-3xl p-6 sm:p-8 space-y-6"
        >
          <div className="flex items-center justify-between">
            <div>
              <h1 className="font-display text-2xl font-bold text-white">
                Set up your Knect profile
              </h1>
              <p className="text-sm text-zinc-400 mt-1">
                Others will see this when swiping, reacting, and joining live rooms.
              </p>
            </div>
            <Sparkles className="w-6 h-6 text-violet-400 shrink-0" />
          </div>

          <div className="flex items-center gap-5">
            <div className="relative w-24 h-28 rounded-2xl overflow-hidden bg-[#1E212B] shrink-0">
              <img
                src={photoUrl}
                alt="Profile preview"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              {uploadingPhoto ? (
                <div className="absolute inset-0 bg-black/55 backdrop-blur-[1px] flex flex-col items-center justify-center gap-1 text-xs font-medium text-white">
                  <Loader2 className="w-5 h-5 animate-spin text-violet-300" />
                  <span>Uploading</span>
                </div>
              ) : (
                <label className="absolute inset-0 bg-black/45 opacity-0 hover:opacity-100 transition-opacity flex flex-col items-center justify-center cursor-pointer text-xs font-medium text-white gap-1">
                  <Camera className="w-5 h-5" />
                  <span>Upload</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoUpload}
                    className="hidden"
                  />
                </label>
              )}
            </div>
            <div className="flex-1 space-y-2">
              <p className="text-xs font-medium text-zinc-300">
                Upload a photo or pick a starter avatar
              </p>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {PORTRAIT_ASSETS.slice(0, 4).map((asset, idx) => (
                  <button
                    key={asset}
                    type="button"
                    onClick={() => setPhotoUrl(asset)}
                    className={`w-11 h-11 rounded-xl overflow-hidden border-2 shrink-0 cursor-pointer ${
                      photoUrl === asset ? 'border-violet-500' : 'border-transparent opacity-70 hover:opacity-100'
                    }`}
                  >
                    <img
                      src={asset}
                      alt={`Preset ${idx + 1}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-zinc-300">Display Name</span>
              <input
                type="text"
                required
                maxLength={60}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-zinc-300">Username</span>
              <input
                type="text"
                required
                maxLength={32}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="username"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-zinc-300">Age (18+)</span>
              <input
                type="number"
                min={18}
                max={99}
                required
                value={age}
                onChange={(e) => setAge(Number(e.target.value))}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-zinc-300">City / Country</span>
              <input
                type="text"
                maxLength={80}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Bengaluru, India"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-zinc-300">Bio</span>
            <textarea
              rows={2}
              maxLength={300}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="What are you into or looking to talk about?"
              className="w-full p-3.5 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500 resize-none"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-zinc-300">Social App</span>
              <select
                value={socialPlatform}
                onChange={(e) => setSocialPlatform(e.target.value as SocialPlatform)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
              >
                <option value="instagram">Instagram</option>
                <option value="snapchat">Snapchat</option>
                <option value="none">None</option>
              </select>
            </label>
            <label className="sm:col-span-2 block space-y-1.5">
              <span className="text-xs font-medium text-zinc-300">Social Handle (Optional)</span>
              <input
                type="text"
                maxLength={50}
                value={socialHandle}
                onChange={(e) => setSocialHandle(e.target.value)}
                placeholder="@yourhandle"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
              />
            </label>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-medium text-zinc-300">Interests</span>
            <div className="flex flex-wrap gap-2">
              {INTEREST_OPTIONS.map((item) => {
                const active = interests.includes(item);
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => toggleInterest(item)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-violet-600 text-white'
                        : 'bg-[#1A1D26] text-zinc-300 hover:bg-[#232734]'
                    }`}
                  >
                    {active && <Check className="w-3.5 h-3.5" />}
                    <span>{item}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {authError && <p className="text-sm text-rose-400">{authError}</p>}

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[48px] rounded-full bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Creating your account...' : 'Start Connecting'}
          </button>
        </form>
      </div>
    );
  }

  return null;
};
