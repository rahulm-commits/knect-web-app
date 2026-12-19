import React, { useEffect, useRef, useState } from 'react';
import { signOut } from 'firebase/auth';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  Check,
  Eye,
  EyeOff,
  Film,
  Loader2,
  LogOut,
  Plus,
  Square,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import {
  auth,
  compressImageFileToDataUrl,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { PublicProfile, SocialPlatform } from '../types';
import { PWAInstallButton } from './PWAInstallButton';
import {
  buildMaxNsAudioConstraintCandidates,
  enhanceMediaStreamAudio,
} from '../lib/audioQuality';

interface ProfileModalProps {
  profile: PublicProfile;
  email: string;
  onClose: () => void;
  onUpdated: (updated: PublicProfile) => void;
}

const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const MAX_RECORD_SECONDS = 30;

function pickVideoRecorderMime(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  profile,
  email,
  onClose,
  onUpdated,
}) => {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [username, setUsername] = useState(profile.username);
  const [age, setAge] = useState(profile.age);
  const [location, setLocation] = useState(profile.location);
  const [bio, setBio] = useState(profile.bio);
  const [socialPlatform, setSocialPlatform] = useState<SocialPlatform>(profile.socialPlatform);
  const [socialHandle, setSocialHandle] = useState(profile.socialHandle);
  const [photos, setPhotos] = useState<string[]>(
    profile.photos.length > 0 ? profile.photos : [profile.photoUrl]
  );
  const [uploadingPhotoPreview, setUploadingPhotoPreview] = useState<string | null>(null);
  const uploadingPhotoPreviewRef = useRef<string | null>(null);
  const [videoUrl, setVideoUrl] = useState(profile.videoUrl || '');
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [videoNotice, setVideoNotice] = useState<string | null>(null);

  const [recordingMode, setRecordingMode] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

  const [isDiscoverable, setIsDiscoverable] = useState(profile.isDiscoverable);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopRecorderStream = () => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    if (recordStreamRef.current) {
      recordStreamRef.current.getTracks().forEach((t) => t.stop());
      recordStreamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
    setIsRecording(false);
    setRecordingMode(false);
    setRecordSeconds(0);
  };

  useEffect(() => {
    return () => {
      stopRecorderStream();
    };
  }, []);

  const uploadProfileVideoBlob = async (blob: Blob, filename: string) => {
    if (blob.size === 0) {
      setError('Selected video is empty.');
      return;
    }
    if (blob.size > MAX_VIDEO_BYTES) {
      setError('Video must be 25 MB or smaller.');
      return;
    }

    setUploadingVideo(true);
    setError(null);
    setVideoNotice(null);

    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        setError('Please sign in again before posting a video.');
        return;
      }

      const resp = await fetch('/api/profile/video', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': blob.type || 'video/webm',
          'X-Video-Filename': filename,
        },
        body: blob,
      });
      const data = (await resp.json().catch(() => ({}))) as {
        videoUrl?: string;
        error?: string;
      };
      if (!resp.ok || !data.videoUrl) {
        setError(data.error || 'Could not upload profile video.');
        return;
      }

      await updateDoc(doc(db, 'publicProfiles', profile.uid), {
        videoUrl: data.videoUrl,
        updatedAt: serverTimestamp(),
      });
      setVideoUrl(data.videoUrl);
      onUpdated({
        ...profile,
        displayName,
        username,
        age,
        location,
        bio,
        socialHandle,
        socialPlatform,
        photoUrl: photos[0] || profile.photoUrl,
        photos,
        videoUrl: data.videoUrl,
        isDiscoverable,
      });
      setVideoNotice('Video posted to your profile!');
      setTimeout(() => setVideoNotice(null), 2600);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post video.');
    } finally {
      setUploadingVideo(false);
    }
  };

  const handleVideoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      setError('Please select a valid video file (MP4, WebM, MOV).');
      return;
    }
    await uploadProfileVideoBlob(file, file.name);
  };

  const handleRemoveVideo = async () => {
    setUploadingVideo(true);
    setError(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (token) {
        await fetch('/api/profile/video', {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => {});
      }
      await updateDoc(doc(db, 'publicProfiles', profile.uid), {
        videoUrl: '',
        updatedAt: serverTimestamp(),
      });
      setVideoUrl('');
      onUpdated({
        ...profile,
        videoUrl: '',
      });
      setVideoNotice('Profile video removed.');
      setTimeout(() => setVideoNotice(null), 2000);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `publicProfiles/${profile.uid}`);
    } finally {
      setUploadingVideo(false);
    }
  };

  const openCameraRecorder = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Video recording is not supported on this browser. Please upload a video file instead.');
      return;
    }
    setError(null);
    try {
      const audioConstraint = buildMaxNsAudioConstraintCandidates(1)[0];
      let rawStream: MediaStream;
      try {
        rawStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1080 }, height: { ideal: 1920 } },
          audio: audioConstraint,
        });
      } catch {
        rawStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 1280 } },
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      }
      const stream = enhanceMediaStreamAudio(rawStream);
      recordStreamRef.current = stream;
      setRecordingMode(true);
      setTimeout(() => {
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = stream;
          previewVideoRef.current.play().catch(() => {});
        }
      }, 40);
    } catch {
      setError('Camera/mic permission is required to record a profile video.');
    }
  };

  const startClipRecording = () => {
    const stream = recordStreamRef.current;
    if (!stream) return;
    const mimeType = pickVideoRecorderMime();
    const chunks: Blob[] = [];
    recordChunksRef.current = chunks;

    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, {
            mimeType,
            videoBitsPerSecond: 3_000_000,
            audioBitsPerSecond: 128_000,
          })
        : new MediaRecorder(stream, { videoBitsPerSecond: 3_000_000, audioBitsPerSecond: 128_000 });
    } catch {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_500_000 })
        : new MediaRecorder(stream);
    }
    recorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    recorder.onstop = () => {
      const recordedChunks = recordChunksRef.current;
      recordChunksRef.current = [];
      const finalType = recorder.mimeType || mimeType || 'video/webm';
      const blob = new Blob(recordedChunks, { type: finalType });
      stopRecorderStream();
      if (blob.size > 0) {
        const ext = finalType.includes('mp4') ? 'mp4' : 'webm';
        void uploadProfileVideoBlob(blob, `profile_clip.${ext}`);
      }
    };

    recorder.start(250);
    setIsRecording(true);
    setRecordSeconds(0);
    recordTimerRef.current = setInterval(() => {
      setRecordSeconds((prev) => {
        if (prev + 1 >= MAX_RECORD_SECONDS) {
          if (recorderRef.current && recorderRef.current.state === 'recording') {
            recorderRef.current.stop();
          }
          return MAX_RECORD_SECONDS;
        }
        return prev + 1;
      });
    }, 1000);
  };

  const finishClipRecording = () => {
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    } else {
      stopRecorderStream();
    }
  };

  useEffect(() => {
    return () => {
      if (uploadingPhotoPreviewRef.current) {
        URL.revokeObjectURL(uploadingPhotoPreviewRef.current);
        uploadingPhotoPreviewRef.current = null;
      }
    };
  }, []);

  const handleAddPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || photos.length >= 5 || uploadingPhotoPreviewRef.current) return;
    const previewUrl = URL.createObjectURL(file);
    uploadingPhotoPreviewRef.current = previewUrl;
    setUploadingPhotoPreview(previewUrl);
    setError(null);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setPhotos((prev) => [...prev, compressed].slice(0, 5));
    } catch {
      setError('Could not process selected photo.');
    } finally {
      if (uploadingPhotoPreviewRef.current === previewUrl) {
        uploadingPhotoPreviewRef.current = null;
        setUploadingPhotoPreview(null);
      }
      URL.revokeObjectURL(previewUrl);
    }
  };

  const handleRemovePhoto = (index: number) => {
    if (photos.length <= 1) return;
    setPhotos((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = displayName.trim().slice(0, 60);
    const cleanUser = username.trim().replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 32);
    if (!cleanName || cleanUser.length < 2) {
      setError('Display name and username (2+ chars) are required.');
      return;
    }

    setSaving(true);
    setError(null);
    const updatedFields = {
      displayName: cleanName,
      username: cleanUser,
      age: Math.min(99, Math.max(18, Number(age) || 21)),
      location: location.trim().slice(0, 80),
      bio: bio.trim().slice(0, 300),
      socialHandle: socialHandle.trim().slice(0, 50),
      socialPlatform: socialHandle.trim() ? socialPlatform : ('none' as SocialPlatform),
      photoUrl: photos[0] || profile.photoUrl,
      photos,
      videoUrl: videoUrl.trim().slice(0, 2048),
      interests: profile.interests,
      isDiscoverable,
      isBoosted: profile.isBoosted,
      updatedAt: serverTimestamp(),
    };

    try {
      await updateDoc(doc(db, 'publicProfiles', profile.uid), updatedFields);
      onUpdated({
        ...profile,
        ...updatedFields,
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `publicProfiles/${profile.uid}`);
    } finally {
      setSaving(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="max-w-lg w-full max-h-[90vh] overflow-y-auto bg-[#13151C] border border-white/10 rounded-3xl p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-xl font-bold text-white">Your Profile</h2>
            <p className="text-xs text-zinc-400">{email}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopRecorderStream();
              onClose();
            }}
            aria-label="Close profile"
            className="min-w-[44px] min-h-[44px] rounded-full bg-[#1C1F2A] text-zinc-200 flex items-center justify-center hover:bg-[#252938] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="space-y-2">
            <span className="text-xs font-medium text-zinc-300">
              Photos ({photos.length}/5) — first photo is your primary card
            </span>
            <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-1">
              {photos.map((src, idx) => (
                <div
                  key={`${idx}-${src.slice(0, 24)}`}
                  className="relative w-20 h-24 rounded-2xl overflow-hidden bg-[#1D202A] shrink-0"
                >
                  <img
                    src={src}
                    alt={`Photo ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  {photos.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemovePhoto(idx)}
                      aria-label="Remove photo"
                      className="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/70 text-white flex items-center justify-center hover:bg-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
              {uploadingPhotoPreview && (
                <div className="relative w-20 h-24 rounded-2xl overflow-hidden bg-[#1D202A] shrink-0 border border-violet-400/50">
                  <img
                    src={uploadingPhotoPreview}
                    alt="Uploading photo preview"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-black/55 backdrop-blur-[1px] flex flex-col items-center justify-center gap-1 text-white">
                    <Loader2 className="w-4 h-4 animate-spin text-violet-300" />
                    <span className="text-[10px] font-semibold">Uploading</span>
                  </div>
                </div>
              )}
              {photos.length < 5 && !uploadingPhotoPreview && (
                <label className="w-20 h-24 rounded-2xl border border-dashed border-white/20 bg-[#1A1D26] hover:bg-[#222632] flex flex-col items-center justify-center gap-1 text-xs text-zinc-300 shrink-0 cursor-pointer">
                  <Plus className="w-5 h-5" />
                  <span>Add</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleAddPhoto}
                    className="hidden"
                  />
                </label>
              )}
            </div>
          </div>

          {/* Profile Video Section */}
          <div className="rounded-2xl bg-[#1A1D26] border border-white/[0.08] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Film className="w-4 h-4 text-violet-300" />
                <span className="text-xs font-semibold text-white">Profile Video</span>
              </div>
              {videoNotice && (
                <span className="text-[11px] font-medium text-emerald-300">{videoNotice}</span>
              )}
            </div>

            {recordingMode ? (
              <div className="space-y-2.5">
                <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3]">
                  <video
                    ref={previewVideoRef}
                    muted
                    playsInline
                    className="w-full h-full object-cover -scale-x-100"
                  />
                  {isRecording && (
                    <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-rose-600 text-white text-[11px] font-mono font-bold flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                      {recordSeconds}s / {MAX_RECORD_SECONDS}s
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={stopRecorderStream}
                    className="min-h-[40px] px-4 rounded-full bg-[#242836] text-zinc-300 text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  {isRecording ? (
                    <button
                      type="button"
                      onClick={finishClipRecording}
                      className="flex-1 min-h-[40px] rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-white" />
                      <span>Stop &amp; Post Video</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={startClipRecording}
                      className="flex-1 min-h-[40px] rounded-full bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Video className="w-4 h-4" />
                      <span>Start Recording</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {videoUrl && (
                  <div className="relative rounded-2xl overflow-hidden bg-black aspect-video">
                    <video
                      src={videoUrl}
                      controls
                      playsInline
                      loop
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      disabled={uploadingVideo}
                      onClick={() => void handleRemoveVideo()}
                      aria-label="Remove profile video"
                      className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/75 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <label
                    className={`flex-1 min-h-[40px] px-3 rounded-full bg-[#242836] hover:bg-[#2E3345] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                      uploadingVideo ? 'opacity-50 pointer-events-none' : ''
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingVideo ? 'Posting video...' : videoUrl ? 'Replace Video' : 'Upload Video'}</span>
                    <input
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime,video/*"
                      disabled={uploadingVideo}
                      onChange={handleVideoFileChange}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={uploadingVideo}
                    onClick={() => void openCameraRecorder()}
                    className="min-h-[40px] px-3.5 rounded-full bg-violet-600/20 hover:bg-violet-600/35 border border-violet-400/30 text-violet-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Video className="w-3.5 h-3.5" />
                    <span>Record</span>
                  </button>
                </div>
                <p className="text-[11px] text-zinc-400">
                  Post a video up to 25 MB (MP4, WebM, MOV) or record a 30s intro clip.
                </p>
              </>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-300">Display Name</span>
              <input
                type="text"
                required
                maxLength={60}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-300">Username</span>
              <input
                type="text"
                required
                maxLength={32}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-300">Age</span>
              <input
                type="number"
                min={18}
                max={99}
                value={age}
                onChange={(e) => setAge(Number(e.target.value))}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-300">Location</span>
              <input
                type="text"
                maxLength={80}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-zinc-300">Bio</span>
            <textarea
              rows={2}
              maxLength={300}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full p-3 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500 resize-none"
            />
          </label>

          <div className="grid grid-cols-3 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-300">Social</span>
              <select
                value={socialPlatform}
                onChange={(e) => setSocialPlatform(e.target.value as SocialPlatform)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white"
              >
                <option value="instagram">Instagram</option>
                <option value="snapchat">Snapchat</option>
                <option value="none">None</option>
              </select>
            </label>
            <label className="col-span-2 block space-y-1">
              <span className="text-xs font-medium text-zinc-300">Handle</span>
              <input
                type="text"
                maxLength={50}
                value={socialHandle}
                onChange={(e) => setSocialHandle(e.target.value)}
                placeholder="@handle"
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white"
              />
            </label>
          </div>

          <button
            type="button"
            onClick={() => setIsDiscoverable((v) => !v)}
            className="w-full min-h-[44px] px-4 rounded-2xl bg-[#1A1D26] flex items-center justify-between text-sm text-zinc-200 cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              {isDiscoverable ? (
                <Eye className="w-4 h-4 text-emerald-400" />
              ) : (
                <EyeOff className="w-4 h-4 text-zinc-400" />
              )}
              <span>Show me in Discover &amp; Fast Add</span>
            </span>
            <span className="text-xs font-semibold text-zinc-400">
              {isDiscoverable ? 'Visible' : 'Hidden'}
            </span>
          </button>

          <PWAInstallButton variant="row" />

          {error && <p className="text-sm text-rose-400">{error}</p>}

          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={saving || uploadingVideo}
              className="flex-1 min-h-[46px] rounded-full bg-white text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 hover:bg-zinc-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              {savedNotice ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>Saved</span>
                </>
              ) : (
                <span>{saving ? 'Saving...' : 'Save Changes'}</span>
              )}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[46px] px-4 rounded-full bg-[#1F222E] text-rose-300 font-semibold text-sm flex items-center gap-2 hover:bg-rose-950/50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
