import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  GripVertical,
  ImagePlus,
  Loader2,
  RefreshCw,
  Star,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api.ts';

const MAX_IMAGES = 10;
const MAX_RAW_FILE_BYTES = 15 * 1024 * 1024; // 15 MB raw input ceiling before optimization
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif']);
const ALLOWED_EXTENSIONS = /\.(jpe?g|png|webp|avif)$/i;

interface UploadingItem {
  tempId: string;
  previewUrl: string;
  name: string;
}

interface ProductImageManagerProps {
  images: string[];
  onChange: (nextImages: string[]) => void;
  productTitle?: string;
  onUploadingChange?: (isUploading: boolean) => void;
  compact?: boolean;
  uploadEndpoint?: string;
}

function isAllowedImageFile(file: File): boolean {
  if (file.type && ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
    return true;
  }
  return ALLOWED_EXTENSIONS.test(file.name || '');
}

const MAX_TARGET_UPLOAD_BYTES = 2.2 * 1024 * 1024;

function isManagedProductUrl(url: string): boolean {
  return url.startsWith('/uploads/products/');
}

function encodeCanvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), mime, quality);
  });
}

async function optimizeImageFile(file: File): Promise<{ blob: Blob; filename: string }> {
  const safeBaseName = (file.name || 'product-image').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '-');

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    const renderScaled = async (maxSide: number, quality: number): Promise<Blob | null> => {
      const scale = width > 0 && height > 0 ? Math.min(1, maxSide / Math.max(width, height)) : 1;
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, targetW, targetH);
      return encodeCanvasToBlob(canvas, 'image/webp', quality);
    };

    const isAlreadyAvif = file.type.toLowerCase() === 'image/avif' || /\.avif$/i.test(file.name || '');
    if (isAlreadyAvif && file.size <= MAX_TARGET_UPLOAD_BYTES && Math.max(width, height) <= 1600) {
      return { blob: file, filename: file.name || `${safeBaseName}.avif` };
    }

    let candidate = await renderScaled(1600, 0.86);
    if (candidate && candidate.size > MAX_TARGET_UPLOAD_BYTES) {
      candidate = await renderScaled(1280, 0.78);
    }
    if (candidate && candidate.size > MAX_TARGET_UPLOAD_BYTES) {
      candidate = await renderScaled(1024, 0.72);
    }
    if (candidate && (candidate.size < file.size || file.size > MAX_TARGET_UPLOAD_BYTES || Math.max(width, height) > 1600)) {
      return { blob: candidate, filename: `${safeBaseName}.webp` };
    }
    return { blob: file, filename: file.name || `${safeBaseName}.jpg` };
  } catch {
    return { blob: file, filename: file.name || `${safeBaseName}.jpg` };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function uploadFilesWithProgress(
  files: Array<{ blob: Blob; filename: string }>,
  uploadEndpoint: string,
  onProgress: (percent: number) => void
): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    for (const item of files) {
      formData.append('images', item.blob, item.filename);
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api${uploadEndpoint}`);
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    const token = getAuthToken();
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as { urls?: string[]; error?: string };
        if (xhr.status >= 200 && xhr.status < 300 && Array.isArray(parsed.urls)) {
          onProgress(100);
          resolve(parsed.urls);
        } else {
          reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading product images.'));
    xhr.send(formData);
  });
}

export function ProductImageManager({
  images,
  onChange,
  productTitle = 'Product Preview',
  onUploadingChange,
  compact = false,
  uploadEndpoint = '/admin/upload-product-images',
}: ProductImageManagerProps) {
  const multiInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceIdxRef = useRef<number | null>(null);

  const [dragOverZone, setDragOverZone] = useState(false);
  const [dragTileIdx, setDragTileIdx] = useState<number | null>(null);
  const [dropTileIdx, setDropTileIdx] = useState<number | null>(null);

  const [uploadingItems, setUploadingItems] = useState<UploadingItem[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');

  const [customerPreviewOpen, setCustomerPreviewOpen] = useState(false);
  const [previewActiveIdx, setPreviewActiveIdx] = useState(0);
  const [previewZoomed, setPreviewZoomed] = useState(false);

  const imagesRef = useRef(images);
  imagesRef.current = images;

  useEffect(() => {
    onUploadingChange?.(uploadingItems.length > 0);
  }, [uploadingItems.length, onUploadingChange]);

  useEffect(() => {
    if (previewActiveIdx >= images.length) {
      setPreviewActiveIdx(Math.max(0, images.length - 1));
    }
  }, [images.length, previewActiveIdx]);

  const handleSelectedFiles = async (fileList: FileList | File[]) => {
    setErrorMessage('');
    setStatusMessage('');

    const rawFiles = Array.from(fileList);
    if (rawFiles.length === 0) return;

    const currentCount = imagesRef.current.length;
    const remainingSlots = MAX_IMAGES - currentCount;
    if (remainingSlots <= 0) {
      setErrorMessage(`Maximum ${MAX_IMAGES} images per product reached. Remove an existing image before adding more.`);
      return;
    }

    const errors: string[] = [];
    const validFiles: File[] = [];
    for (const file of rawFiles) {
      if (!isAllowedImageFile(file)) {
        errors.push(`"${file.name}" skipped (only JPG, JPEG, PNG, WEBP, and AVIF are supported).`);
        continue;
      }
      if (file.size === 0 || file.size > MAX_RAW_FILE_BYTES) {
        errors.push(`"${file.name}" skipped (must be between 1 KB and 15 MB).`);
        continue;
      }
      validFiles.push(file);
    }

    if (validFiles.length > remainingSlots) {
      errors.push(`Only ${remainingSlots} more image slot${remainingSlots === 1 ? '' : 's'} available (max ${MAX_IMAGES} total). Extra files were skipped.`);
    }

    const accepted = validFiles.slice(0, remainingSlots);
    if (errors.length > 0) {
      setErrorMessage(errors.join(' '));
    }
    if (accepted.length === 0) return;

    const tempItems: UploadingItem[] = accepted.map((file, idx) => ({
      tempId: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2)}`,
      previewUrl: URL.createObjectURL(file),
      name: file.name,
    }));

    setUploadingItems(tempItems);
    setUploadProgress(5);

    try {
      const uploadedUrls: string[] = [];
      for (let i = 0; i < accepted.length; i++) {
        const optimized = await optimizeImageFile(accepted[i]);
        const urls = await uploadFilesWithProgress([optimized], uploadEndpoint, (pct) => {
          const aggregate = Math.round(((i + pct / 100) / accepted.length) * 100);
          setUploadProgress(Math.max(5, Math.min(99, aggregate)));
        });
        if (urls[0]) {
          uploadedUrls.push(urls[0]);
          const mergedSoFar = [...imagesRef.current, urls[0]].slice(0, MAX_IMAGES);
          imagesRef.current = mergedSoFar;
          onChange(mergedSoFar);
        }
      }
      setUploadProgress(100);
      setStatusMessage(`${uploadedUrls.length} image${uploadedUrls.length === 1 ? '' : 's'} uploaded and optimized.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to upload selected images.');
    } finally {
      for (const t of tempItems) {
        URL.revokeObjectURL(t.previewUrl);
      }
      setUploadingItems([]);
      setUploadProgress(0);
    }
  };

  const handleReplaceFile = async (file: File | undefined, targetIdx: number | null) => {
    if (!file || targetIdx === null) return;
    setErrorMessage('');
    setStatusMessage('');

    if (!isAllowedImageFile(file)) {
      setErrorMessage(`"${file.name}" is not a supported format. Use JPG, JPEG, PNG, WEBP, or AVIF.`);
      return;
    }
    if (file.size === 0 || file.size > MAX_RAW_FILE_BYTES) {
      setErrorMessage(`"${file.name}" must be under 15 MB.`);
      return;
    }

    const tempItem: UploadingItem = {
      tempId: `replace-${Date.now()}`,
      previewUrl: URL.createObjectURL(file),
      name: file.name,
    };
    setUploadingItems([tempItem]);
    setUploadProgress(15);

    const oldUrl = imagesRef.current[targetIdx];
    try {
      const optimized = await optimizeImageFile(file);
      const [newUrl] = await uploadFilesWithProgress([optimized], uploadEndpoint, (pct) =>
        setUploadProgress(Math.max(25, pct))
      );
      if (newUrl) {
        const next = [...imagesRef.current];
        next[targetIdx] = newUrl;
        onChange(next);
        setStatusMessage('Product image replaced cleanly.');
        if (oldUrl && isManagedProductUrl(oldUrl)) {
          apiFetch(uploadEndpoint, {
            method: 'DELETE',
            body: JSON.stringify({ url: oldUrl }),
          }).catch(() => {});
        }
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to replace image.');
    } finally {
      URL.revokeObjectURL(tempItem.previewUrl);
      setUploadingItems([]);
      setUploadProgress(0);
      replaceIdxRef.current = null;
    }
  };

  const handleRemoveImage = (idx: number) => {
    const targetUrl = images[idx];
    const next = images.filter((_, i) => i !== idx);
    onChange(next);
    setStatusMessage('Image removed from gallery.');
    if (targetUrl && isManagedProductUrl(targetUrl)) {
      apiFetch(uploadEndpoint, {
        method: 'DELETE',
        body: JSON.stringify({ url: targetUrl }),
      }).catch(() => {});
    }
  };

  const handleSetAsMain = (idx: number) => {
    if (idx === 0 || idx < 0 || idx >= images.length) return;
    const chosen = images[idx];
    const rest = images.filter((_, i) => i !== idx);
    onChange([chosen, ...rest]);
    setStatusMessage('Main product image updated.');
  };

  const handleMoveImage = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= images.length || fromIdx === toIdx) return;
    const next = [...images];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onChange(next);
  };

  const isUploading = uploadingItems.length > 0;
  const mainImage = images[0] || '';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold text-[#0B1F3A] dark:text-slate-100 flex items-center gap-2">
            <ImagePlus className="w-4 h-4 text-[#1746A2]" />
            <span>Upload Product Images</span>
            <span className="text-[11px] font-medium text-[#667085] dark:text-slate-400 tabular-nums">
              ({images.length} / {MAX_IMAGES})
            </span>
          </h4>
          <p className="text-[11px] text-[#667085] dark:text-slate-400 mt-0.5">
            First image is used as the Main Product Image. Drag tiles or use arrows to reorder.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {images.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setPreviewActiveIdx(0);
                setPreviewZoomed(false);
                setCustomerPreviewOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#101828] dark:text-slate-100 hover:border-[#1746A2] hover:text-[#1746A2] cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Preview Customer View</span>
            </button>
          )}
          <button
            type="button"
            disabled={isUploading || images.length >= MAX_IMAGES}
            onClick={() => multiInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1746A2] hover:bg-[#133A88] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Images</span>
          </button>
        </div>
      </div>

      {/* Native file picker inputs (gallery / phone storage / desktop) */}
      <input
        ref={multiInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/jpg,image/png,image/webp,image/avif"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleSelectedFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept="image/jpeg,image/jpg,image/png,image/webp,image/avif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          handleReplaceFile(file, replaceIdxRef.current);
          e.target.value = '';
        }}
      />

      {/* Drag & Drop Zone */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => {
          if (!isUploading && images.length < MAX_IMAGES) {
            multiInputRef.current?.click();
          }
        }}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !isUploading && images.length < MAX_IMAGES) {
            e.preventDefault();
            multiInputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (e.dataTransfer.types.includes('Files')) {
            setDragOverZone(true);
          }
        }}
        onDragLeave={() => setDragOverZone(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOverZone(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            handleSelectedFiles(e.dataTransfer.files);
          }
        }}
        className={`rounded-2xl border-2 border-dashed transition-colors ${
          compact ? 'p-4' : 'p-6 sm:p-8'
        } text-center cursor-pointer ${
          dragOverZone
            ? 'border-[#1746A2] bg-[#EFF6FF] dark:bg-blue-950/30'
            : 'border-[#D0D5DD] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/60 hover:border-[#1746A2] hover:bg-[#F5F9FF] dark:hover:bg-slate-800'
        } ${images.length >= MAX_IMAGES ? 'opacity-60 cursor-not-allowed' : ''}`}
      >
        <div className="mx-auto w-12 h-12 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 flex items-center justify-center text-[#1746A2] mb-3 shadow-xs">
          {isUploading ? <Loader2 className="w-6 h-6 animate-spin" /> : <Upload className="w-6 h-6" />}
        </div>
        <p className="text-sm font-semibold text-[#101828] dark:text-slate-100">
          {images.length >= MAX_IMAGES
            ? `Maximum ${MAX_IMAGES} images reached`
            : 'Drag and drop product photos here, or tap to choose from gallery'}
        </p>
        <p className="text-xs text-[#475467] dark:text-slate-400 mt-1">
          Supports JPG, JPEG, PNG, WEBP, AVIF · Up to {MAX_IMAGES} images per product · Automatically optimized for fast loading
        </p>
      </div>

      {/* Real Upload Progress Bar */}
      {isUploading && (
        <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] dark:bg-blue-950/30 dark:border-blue-800 p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-[#1746A2] dark:text-blue-300">
            <span className="flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Optimizing and uploading {uploadingItems.length} image{uploadingItems.length === 1 ? '' : 's'}...
            </span>
            <span className="tabular-nums">{uploadProgress}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-white dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-[#1746A2] transition-all duration-150"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        </div>
      )}

      {/* Status & Validation Feedback */}
      {errorMessage && (
        <div className="rounded-xl border border-red-200 bg-red-50 dark:bg-red-950/30 dark:border-red-900 p-3 flex items-start justify-between gap-2 text-xs text-red-700 dark:text-red-300">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
          <button type="button" onClick={() => setErrorMessage('')} aria-label="Dismiss error" className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {statusMessage && !errorMessage && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-900 p-2.5 flex items-center justify-between gap-2 text-xs text-emerald-700 dark:text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMessage}</span>
          </div>
          <button type="button" onClick={() => setStatusMessage('')} aria-label="Dismiss status" className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Gallery Manager: Main Preview + Draggable Thumbnail Grid */}
      {(images.length > 0 || uploadingItems.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start pt-1">
          {/* Main Product Image Preview */}
          <div className="lg:col-span-4 rounded-2xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className="text-[#1746A2] flex items-center gap-1">
                <Star className="w-3.5 h-3.5 fill-[#1746A2]" />
                Main Product Image
              </span>
              <span className="text-[#667085] dark:text-slate-400">Shown on cards & hero</span>
            </div>
            <div className="aspect-[4/3] rounded-xl overflow-hidden bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 flex items-center justify-center">
              {mainImage ? (
                <img
                  src={mainImage}
                  alt={`${productTitle} main`}
                  width={400}
                  height={300}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover"
                />
              ) : uploadingItems[0] ? (
                <img
                  src={uploadingItems[0].previewUrl}
                  alt="Uploading main preview"
                  width={400}
                  height={300}
                  className="w-full h-full object-cover opacity-70"
                />
              ) : null}
            </div>
          </div>

          {/* All Gallery Thumbnails (Drag-to-reorder + Main / Replace / Delete) */}
          <div className="lg:col-span-8">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {images.map((url, idx) => {
                const isMain = idx === 0;
                const isDropTarget = dropTileIdx === idx && dragTileIdx !== idx;
                return (
                  <div
                    key={`${url}-${idx}`}
                    draggable
                    onDragStart={(e) => {
                      setDragTileIdx(idx);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(idx));
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragTileIdx !== null && dragTileIdx !== idx) {
                        setDropTileIdx(idx);
                      }
                    }}
                    onDragLeave={() => {
                      if (dropTileIdx === idx) setDropTileIdx(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const from = dragTileIdx;
                      setDragTileIdx(null);
                      setDropTileIdx(null);
                      if (from !== null && from !== idx) {
                        handleMoveImage(from, idx);
                      }
                    }}
                    onDragEnd={() => {
                      setDragTileIdx(null);
                      setDropTileIdx(null);
                    }}
                    className={`group rounded-xl border bg-white dark:bg-slate-900 overflow-hidden transition-all ${
                      isDropTarget
                        ? 'border-[#1746A2] ring-2 ring-[#1746A2]/25 scale-[1.02]'
                        : isMain
                        ? 'border-[#1746A2]'
                        : 'border-[#E4E7EC] dark:border-slate-700'
                    }`}
                  >
                    <div className="relative aspect-[4/3] bg-[#F8FAFC] dark:bg-slate-800">
                      <img src={url} alt={`${productTitle} ${idx + 1}`} width={240} height={180} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                      <div className="absolute top-1.5 left-1.5 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/65 text-white text-[10px] font-semibold">
                        <GripVertical className="w-3 h-3 opacity-80" />
                        <span>{isMain ? 'Main' : `#${idx + 1}`}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveImage(idx)}
                        aria-label={`Remove image ${idx + 1}`}
                        title="Delete image"
                        className="absolute top-1.5 right-1.5 w-8 h-8 rounded-lg bg-white/95 text-red-600 hover:bg-red-600 hover:text-white flex items-center justify-center shadow-xs cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="p-1.5 flex items-center justify-between gap-1 border-t border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-900/80 text-[10px]">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveImage(idx, idx - 1)}
                          aria-label="Move image left"
                          title="Move left"
                          className="min-w-[32px] min-h-[32px] rounded-md flex items-center justify-center hover:bg-white dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === images.length - 1}
                          onClick={() => handleMoveImage(idx, idx + 1)}
                          aria-label="Move image right"
                          title="Move right"
                          className="min-w-[32px] min-h-[32px] rounded-md flex items-center justify-center hover:bg-white dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        {!isMain && (
                          <button
                            type="button"
                            onClick={() => handleSetAsMain(idx)}
                            title="Set as Main Image"
                            className="px-2 min-h-[32px] rounded-md bg-[#EFF6FF] text-[#1746A2] font-semibold hover:bg-[#1746A2] hover:text-white cursor-pointer"
                          >
                            Main
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            replaceIdxRef.current = idx;
                            replaceInputRef.current?.click();
                          }}
                          title="Replace image"
                          aria-label={`Replace image ${idx + 1}`}
                          className="min-w-[32px] min-h-[32px] rounded-md flex items-center justify-center hover:bg-white dark:hover:bg-slate-800 text-[#667085] hover:text-[#101828] cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Immediate preview placeholders while uploading */}
              {uploadingItems.map((item) => (
                <div
                  key={item.tempId}
                  className="rounded-xl border border-[#BFDBFE] bg-white dark:bg-slate-900 overflow-hidden"
                >
                  <div className="relative aspect-[4/3] bg-[#F8FAFC] dark:bg-slate-800">
                    <img src={item.previewUrl} alt={item.name} className="w-full h-full object-cover opacity-55" />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                      <Loader2 className="w-5 h-5 text-white animate-spin" />
                    </div>
                  </div>
                  <div className="p-1.5 text-[10px] font-medium text-[#1746A2] truncate text-center">
                    Uploading...
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Customer Gallery Preview Modal */}
      {customerPreviewOpen && images.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Customer product gallery preview"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setCustomerPreviewOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl max-w-2xl w-full p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-slate-100">
                  Customer Product Gallery Preview
                </h4>
                <p className="text-xs text-[#667085] dark:text-slate-400 truncate max-w-md">{productTitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setCustomerPreviewOpen(false)}
                aria-label="Close customer preview"
                className="w-8 h-8 rounded-lg border border-[#E4E7EC] dark:border-slate-700 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div
              className="relative aspect-[4/3] rounded-xl overflow-hidden bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 cursor-zoom-in"
              onClick={() => setPreviewZoomed((z) => !z)}
            >
              <img
                src={images[previewActiveIdx] || images[0]}
                alt={productTitle}
                className={`w-full h-full object-contain transition-transform duration-200 ${
                  previewZoomed ? 'scale-150 cursor-zoom-out' : 'scale-100'
                }`}
              />
              <span className="absolute bottom-3 right-3 px-2.5 py-1 rounded-lg bg-white/90 text-[#101828] text-xs font-semibold inline-flex items-center gap-1 border border-[#E4E7EC]">
                <ZoomIn className="w-3.5 h-3.5" />
                {previewZoomed ? 'Reset Zoom' : 'Tap to Zoom'}
              </span>
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {images.map((img, i) => (
                <button
                  key={`${img}-preview-${i}`}
                  type="button"
                  onClick={() => {
                    setPreviewActiveIdx(i);
                    setPreviewZoomed(false);
                  }}
                  className={`w-16 h-14 rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer ${
                    previewActiveIdx === i ? 'border-[#1746A2]' : 'border-[#E4E7EC] dark:border-slate-700'
                  }`}
                >
                  <img src={img} alt={`Preview ${i + 1}`} className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
