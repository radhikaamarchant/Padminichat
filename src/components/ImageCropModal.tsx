import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from 'react';
import { RotateCw, Upload, X, ZoomIn, ZoomOut } from 'lucide-react';
import { AVATAR_MAX_LENGTH, clampCropOffset, computeBaseCoverScale } from '../utils/chatLogic';

interface ImageCropModalProps {
  isOpen: boolean;
  initialImage?: string;
  onClose: () => void;
  onSave: (dataUrl: string) => void;
}

const CROP_VIEW_SIZE = 260;
const EXPORT_SIZE = 144; // Crisp avatar kept compact for Spark plan (4–12 KB)

export function ImageCropModal({ isOpen, initialImage = '', onClose, onSave }: ImageCropModalProps) {
  const [imageSrc, setImageSrc] = useState<string>(initialImage);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [zoom, setZoom] = useState<number>(1);
  const [rotation, setRotation] = useState<number>(0);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragStartRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setImageSrc(initialImage);
      setZoom(1);
      setRotation(0);
      setOffset({ x: 0, y: 0 });
      setErrorMsg('');
    }
  }, [isOpen, initialImage]);

  if (!isOpen) return null;

  const isSwapped = rotation % 180 !== 0;
  const effW = isSwapped ? naturalSize.h : naturalSize.w;
  const effH = isSwapped ? naturalSize.w : naturalSize.h;
  const baseScale = computeBaseCoverScale(effW, effH, CROP_VIEW_SIZE);
  const displayScale = baseScale * zoom;
  const renderedW = effW * displayScale;
  const renderedH = effH * displayScale;

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select a valid image file (JPG, PNG, or WebP).');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setErrorMsg('Image is too large. Please choose a photo under 12 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageSrc(reader.result);
        setZoom(1);
        setRotation(0);
        setOffset({ x: 0, y: 0 });
        setErrorMsg('');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleImageLoad = () => {
    const el = imgRef.current;
    if (!el) return;
    setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
    setOffset({ x: 0, y: 0 });
  };

  const handleZoomChange = (nextZoom: number) => {
    setZoom(nextZoom);
    const nextScale = baseScale * nextZoom;
    setOffset((prev) =>
      clampCropOffset(prev.x, prev.y, effW * nextScale, effH * nextScale, CROP_VIEW_SIZE),
    );
  };

  const handleRotate = () => {
    const nextRot = (rotation + 90) % 360;
    setRotation(nextRot);
    setOffset({ x: 0, y: 0 });
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!imageSrc) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragStartRef.current = {
      px: e.clientX,
      py: e.clientY,
      ox: offset.x,
      oy: offset.y,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.px;
    const dy = e.clientY - dragStartRef.current.py;
    const clamped = clampCropOffset(
      dragStartRef.current.ox + dx,
      dragStartRef.current.oy + dy,
      renderedW,
      renderedH,
      CROP_VIEW_SIZE,
    );
    setOffset(clamped);
  };

  const handlePointerUp = () => {
    setIsDragging(false);
    dragStartRef.current = null;
  };

  const handleSaveCrop = () => {
    const el = imgRef.current;
    if (!el || !imageSrc || naturalSize.w === 0) {
      setErrorMsg('Please upload a photo first.');
      return;
    }

    try {
      const canvas = document.createElement('canvas');
      canvas.width = EXPORT_SIZE;
      canvas.height = EXPORT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, EXPORT_SIZE, EXPORT_SIZE);

      const ratio = EXPORT_SIZE / CROP_VIEW_SIZE;
      ctx.save();
      ctx.translate(EXPORT_SIZE / 2 + offset.x * ratio, EXPORT_SIZE / 2 + offset.y * ratio);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(displayScale * ratio, displayScale * ratio);
      ctx.drawImage(el, -naturalSize.w / 2, -naturalSize.h / 2);
      ctx.restore();

      // Iteratively compress to stay strictly within Firestore avatar limit (32 KB)
      let quality = 0.82;
      let dataUrl = canvas.toDataURL('image/jpeg', quality);
      while (dataUrl.length > AVATAR_MAX_LENGTH && quality > 0.35) {
        quality -= 0.12;
        dataUrl = canvas.toDataURL('image/jpeg', quality);
      }

      if (dataUrl.length > AVATAR_MAX_LENGTH) {
        setErrorMsg('Could not compress this image enough. Please try a simpler photo.');
        return;
      }

      onSave(dataUrl);
      onClose();
    } catch {
      setErrorMsg('Unable to crop this image due to browser security rules. Please upload a local file.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="crop-modal-title"
    >
      <div className="w-full max-w-[360px] overflow-hidden rounded-lg border border-[#E0DFDC] bg-white shadow-xl sm:max-w-md">
        <div className="flex items-center justify-between border-b border-[#E0DFDC] px-4 py-2.5 sm:px-5 sm:py-3.5">
          <h2 id="crop-modal-title" className="text-[15px] font-semibold text-[#191919] sm:text-base">
            Adjust Profile Photo
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo cropper"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#5E5E5E] transition-colors hover:bg-[#F4F2EE] hover:text-[#191919] sm:h-9 sm:w-9"
          >
            <X className="h-4.5 w-4.5 sm:h-5 sm:w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 sm:p-5">
          <div className="flex justify-center">
            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={{ width: CROP_VIEW_SIZE, height: CROP_VIEW_SIZE }}
              className={`relative origin-center scale-[0.9] overflow-hidden rounded-lg border border-[#E0DFDC] bg-[#1F2429] touch-none select-none sm:scale-100 ${
                imageSrc ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : ''
              }`}
              data-testid="crop-canvas-area"
            >
              {imageSrc ? (
                <>
                  <img
                    ref={imgRef}
                    src={imageSrc}
                    alt="Crop preview"
                    onLoad={handleImageLoad}
                    draggable={false}
                    crossOrigin="anonymous"
                    style={{
                      position: 'absolute',
                      left: '50%',
                      top: '50%',
                      width: naturalSize.w ? `${naturalSize.w}px` : 'auto',
                      height: naturalSize.h ? `${naturalSize.h}px` : 'auto',
                      maxWidth: 'none',
                      transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px)) rotate(${rotation}deg) scale(${displayScale})`,
                    }}
                  />
                  {/* Circular mask guide */}
                  <div className="pointer-events-none absolute inset-0 overflow-hidden">
                    <div
                      className="h-full w-full rounded-full border-2 border-white/95"
                      style={{
                        boxShadow: '0 0 0 9999px rgba(0,0,0,0.48)',
                      }}
                    />
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#F4F2EE] text-[#5E5E5E] transition-colors hover:bg-[#EBE9E4]"
                >
                  <Upload className="h-7 w-7 text-[#008069] sm:h-8 sm:w-8" aria-hidden="true" />
                  <span className="text-sm font-semibold text-[#191919]">Choose a Photo</span>
                  <span className="text-xs text-[#5E5E5E]">Drag, zoom & rotate to fit</span>
                </button>
              )}
            </div>
          </div>

          {imageSrc && (
            <p className="mt-1 text-center text-[11px] text-[#5E5E5E] sm:mt-2.5 sm:text-xs">
              Drag photo to reposition inside the circle
            </p>
          )}

          {/* Controls */}
          <div className="mt-3 space-y-2.5 sm:mt-4 sm:space-y-3">
            <div className="flex items-center gap-2.5 sm:gap-3">
              <ZoomOut className="h-4 w-4 shrink-0 text-[#5E5E5E]" aria-hidden="true" />
              <label htmlFor="crop-zoom-range" className="sr-only">
                Zoom photo
              </label>
              <input
                id="crop-zoom-range"
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={zoom}
                disabled={!imageSrc}
                onChange={(e) => handleZoomChange(Number(e.target.value))}
                className="h-1.5 flex-1 cursor-pointer accent-[#008069] disabled:opacity-40"
              />
              <ZoomIn className="h-4 w-4 shrink-0 text-[#5E5E5E]" aria-hidden="true" />
              <span className="w-9 text-right text-[11px] font-medium text-[#5E5E5E] tabular-nums sm:w-10 sm:text-xs">
                {zoom.toFixed(1)}×
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
                aria-label="Upload profile image"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[#E0DFDC] px-3 text-xs font-medium text-[#191919] transition-colors hover:bg-[#F4F2EE] whitespace-nowrap shrink-0 sm:min-h-[38px] sm:px-4 sm:text-sm"
              >
                <Upload className="h-3.5 w-3.5 text-[#008069] sm:h-4 sm:w-4" aria-hidden="true" />
                {imageSrc ? 'Change Photo' : 'Upload Photo'}
              </button>

              <button
                type="button"
                onClick={handleRotate}
                disabled={!imageSrc}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[#E0DFDC] px-3 text-xs font-medium text-[#191919] transition-colors hover:bg-[#F4F2EE] disabled:opacity-40 whitespace-nowrap shrink-0 sm:min-h-[38px] sm:px-4 sm:text-sm"
              >
                <RotateCw className="h-3.5 w-3.5 text-[#008069] sm:h-4 sm:w-4" aria-hidden="true" />
                Rotate 90°
              </button>
            </div>
          </div>

          {errorMsg && (
            <p className="mt-2.5 rounded border border-[#E5B8B4] bg-[#FDF3F2] px-3 py-1.5 text-xs text-[#B24020]" role="alert">
              {errorMsg}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#E0DFDC] bg-[#FAFAF8] px-4 py-2.5 sm:px-5 sm:py-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] rounded-full px-3.5 text-xs font-semibold text-[#5E5E5E] transition-colors hover:bg-[#EBE9E4] hover:text-[#191919] sm:min-h-[40px] sm:px-4 sm:text-sm"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSaveCrop}
            disabled={!imageSrc}
            className="min-h-[36px] rounded-full bg-[#008069] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#006654] disabled:bg-[#9DC7BF] sm:min-h-[40px] sm:px-5 sm:text-sm"
          >
            Save Photo
          </button>
        </div>
      </div>
    </div>
  );
}
