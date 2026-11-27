import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { X, Camera, Upload, Trash2, Check, AlertCircle, Loader2, Image as ImageIcon, MapPin } from 'lucide-react';

interface EditProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (message: string) => void;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

function compressImageFile(
  file: File,
  maxWidth: number,
  maxHeight: number,
  quality: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = (event) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;

        if (width > maxWidth || height > maxHeight) {
          const ratio = Math.min(maxWidth / width, maxHeight / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not initialize image processor.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  });
}

export const EditProfileModal: React.FC<EditProfileModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { user, updateProfile } = useAuth();
  const { isDark } = useTheme();
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  const [displayName, setDisplayName] = useState('');
  const [hometown, setHometown] = useState('');
  const [photoURL, setPhotoURL] = useState<string | null>(null);
  const [coverPhoto, setCoverPhoto] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && user) {
      setDisplayName(user.displayName || '');
      setHometown(user.hometown || '');
      setPhotoURL(user.photoURL || null);
      setCoverPhoto(user.coverPhoto || null);
      setError(null);
    }
  }, [isOpen, user]);

  if (!isOpen || !user) return null;

  const validateFile = (file: File): boolean => {
    if (!ALLOWED_IMAGE_TYPES.has(file.type.toLowerCase())) {
      setError('Please select a valid image file (JPG, PNG, or WebP).');
      return false;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Image file is too large (max 5 MB).');
      return false;
    }
    return true;
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !validateFile(file)) return;
    setError(null);
    try {
      const compressed = await compressImageFile(file, 256, 256, 0.85);
      setPhotoURL(compressed);
    } catch (err: any) {
      setError(err?.message || 'Failed to process profile photo.');
    }
  };

  const handleCoverChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !validateFile(file)) return;
    setError(null);
    try {
      const compressed = await compressImageFile(file, 960, 420, 0.82);
      setCoverPhoto(compressed);
    } catch (err: any) {
      setError(err?.message || 'Failed to process cover photo.');
    }
  };

  const handleRemovePhoto = () => {
    setPhotoURL(null);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = displayName.trim();
    if (!cleanName) {
      setError('Display name cannot be empty.');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      await updateProfile({
        displayName: cleanName,
        hometown: hometown.trim(),
        photoURL,
        coverPhoto,
      });

      if (onSuccess) {
        onSuccess('Profile updated successfully!');
      }
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to update profile. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const currentInitials = (displayName || user.email?.split('@')[0] || 'TR')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 pt-[max(12px,env(safe-area-inset-top,0px))] pb-[max(12px,env(safe-area-inset-bottom,0px))] pl-[max(12px,env(safe-area-inset-left,0px))] pr-[max(12px,env(safe-area-inset-right,0px))] backdrop-blur-sm animate-fade-in ${
        isDark ? 'bg-slate-950/80' : 'bg-slate-900/45'
      }`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-profile-title"
    >
      <div
        className={`relative w-full max-w-md max-h-[calc(100dvh-2rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] rounded-2xl border p-5 sm:p-6 shadow-2xl overflow-y-auto animate-scale-up ${
          isDark
            ? 'bg-slate-900 border-slate-800 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between pb-3.5 border-b ${
            isDark ? 'border-slate-800' : 'border-slate-200'
          }`}
        >
          <div>
            <h3
              id="edit-profile-title"
              className={`text-base font-bold tracking-tight ${
                isDark ? 'text-white' : 'text-slate-900'
              }`}
            >
              Edit Profile
            </h3>
            <p className={`text-xs mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              Update your name, hometown, avatar, and cover photo
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-xl transition cursor-pointer ${
              isDark
                ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
            }`}
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="mt-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* Cover Photo Section */}
          <div
            className={`rounded-xl border overflow-hidden ${
              isDark ? 'bg-slate-950/50 border-slate-800' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="relative h-24 w-full overflow-hidden">
              {coverPhoto ? (
                <img
                  src={coverPhoto}
                  alt="Cover Preview"
                  className="w-full h-full object-cover"
                  onError={() => setCoverPhoto(null)}
                />
              ) : (
                <div
                  className={`w-full h-full flex items-center justify-center ${
                    isDark ? 'bg-slate-800/80 text-slate-500' : 'bg-slate-200/70 text-slate-400'
                  }`}
                >
                  <ImageIcon className="w-6 h-6" />
                </div>
              )}
              <input
                ref={coverInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleCoverChange}
                className="hidden"
              />
            </div>
            <div className="flex items-center justify-between px-3 py-2">
              <span
                className={`text-[11px] font-semibold uppercase tracking-wider ${
                  isDark ? 'text-slate-300' : 'text-slate-600'
                }`}
              >
                Cover Photo
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => coverInputRef.current?.click()}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Upload className="w-3 h-3" />
                  <span>{coverPhoto ? 'Change' : 'Upload'}</span>
                </button>
                {coverPhoto && (
                  <button
                    type="button"
                    onClick={() => {
                      setCoverPhoto(null);
                      setError(null);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-rose-500 hover:bg-rose-500/10 transition cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Avatar Picture Section */}
          <div
            className={`flex flex-col sm:flex-row items-center gap-3.5 p-3.5 rounded-xl border ${
              isDark ? 'bg-slate-950/50 border-slate-800' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="relative group flex-shrink-0">
              {photoURL ? (
                <img
                  src={photoURL}
                  alt="Avatar Preview"
                  className="w-16 h-16 rounded-full object-cover border-2 border-indigo-500/40 bg-slate-800"
                  onError={() => {
                    setError('Unable to load image. Please choose another photo.');
                    setPhotoURL(null);
                  }}
                />
              ) : (
                <div className="w-16 h-16 rounded-full bg-indigo-600 flex items-center justify-center font-bold text-lg text-white">
                  {currentInitials}
                </div>
              )}
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                className="absolute inset-0 bg-black/45 rounded-full opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white cursor-pointer"
                title="Change profile photo"
              >
                <Camera className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 w-full space-y-1.5 text-center sm:text-left">
              <span
                className={`text-[11px] font-semibold block uppercase tracking-wider ${
                  isDark ? 'text-slate-300' : 'text-slate-600'
                }`}
              >
                Profile Photo
              </span>

              <div className="flex flex-wrap gap-2 justify-center sm:justify-start">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleFileChange}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer ${
                    isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Photo</span>
                </button>

                {photoURL && (
                  <button
                    type="button"
                    onClick={handleRemovePhoto}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 text-xs font-medium transition cursor-pointer"
                    title="Remove custom photo and use default avatar"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Display Name Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="edit-profile-name"
              className={`block text-xs font-semibold uppercase tracking-wider ${
                isDark ? 'text-slate-300' : 'text-slate-600'
              }`}
            >
              Full Name
            </label>
            <input
              id="edit-profile-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Abhijith M"
              maxLength={80}
              required
              className={`w-full rounded-xl px-3.5 py-2.5 text-base sm:text-sm border focus:outline-none focus:ring-2 focus:ring-indigo-500/30 transition ${
                isDark
                  ? 'bg-slate-950/80 border-slate-800 text-white placeholder-slate-500 focus:border-indigo-500'
                  : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-indigo-500'
              }`}
            />
          </div>

          {/* Hometown / Location Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="edit-profile-hometown"
              className={`block text-xs font-semibold uppercase tracking-wider ${
                isDark ? 'text-slate-300' : 'text-slate-600'
              }`}
            >
              Hometown
            </label>
            <div className="relative">
              <MapPin
                className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${
                  isDark ? 'text-slate-500' : 'text-slate-400'
                }`}
              />
              <input
                id="edit-profile-hometown"
                type="text"
                value={hometown}
                onChange={(e) => setHometown(e.target.value)}
                placeholder="e.g. Kochi, Kerala"
                maxLength={120}
                className={`w-full rounded-xl pl-9 pr-3.5 py-2.5 text-base sm:text-sm border focus:outline-none focus:ring-2 focus:ring-indigo-500/30 transition ${
                  isDark
                    ? 'bg-slate-950/80 border-slate-800 text-white placeholder-slate-500 focus:border-indigo-500'
                    : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-indigo-500'
                }`}
              />
            </div>
          </div>

          {/* Email (Read-Only) */}
          {user.email && (
            <div className="space-y-1">
              <span
                className={`block text-xs font-semibold uppercase tracking-wider ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                Email Address
              </span>
              <div
                className={`w-full rounded-xl px-3.5 py-2 text-xs border flex items-center justify-between ${
                  isDark
                    ? 'bg-slate-950/40 border-slate-800/70 text-slate-400'
                    : 'bg-slate-50 border-slate-200 text-slate-500'
                }`}
              >
                <span className="truncate">{user.email}</span>
                <span className="flex items-center gap-1 text-[10px] text-emerald-500 font-medium flex-shrink-0">
                  <Check className="w-3 h-3" /> Account
                </span>
              </div>
            </div>
          )}

          {/* Modal Action Buttons */}
          <div
            className={`flex items-center justify-end gap-2.5 pt-3 border-t ${
              isDark ? 'border-slate-800' : 'border-slate-200'
            }`}
          >
            <button
              type="button"
              onClick={onClose}
              disabled={isLoading}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition disabled:opacity-50 cursor-pointer ${
                isDark
                  ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isLoading}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white text-xs font-semibold transition disabled:opacity-60 cursor-pointer"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Save Changes</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
