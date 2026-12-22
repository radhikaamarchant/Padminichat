import { useEffect, useState } from 'react';
import { Download, FileText, File as FileIcon, Loader2, X } from 'lucide-react';
import type { ChatAttachment } from '../types';
import { fetchAuthorizedFileBlob } from '../services/api';
import { formatFileSize } from '../utils/chatLogic';

export function useAuthorizedBlobUrl(url: string | undefined, enabled: boolean): {
  blobUrl: string;
  loading: boolean;
  error: boolean;
} {
  const [blobUrl, setBlobUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!url || !enabled) {
      setBlobUrl('');
      setLoading(false);
      setError(false);
      return;
    }

    let revoked = false;
    let created = '';
    setLoading(true);
    setError(false);

    fetchAuthorizedFileBlob(url)
      .then((blob) => {
        if (revoked) return;
        created = URL.createObjectURL(blob);
        setBlobUrl(created);
      })
      .catch(() => {
        if (!revoked) setError(true);
      })
      .finally(() => {
        if (!revoked) setLoading(false);
      });

    return () => {
      revoked = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [url, enabled]);

  return { blobUrl, loading, error };
}

export async function downloadAttachment(attachment: ChatAttachment): Promise<void> {
  const blob = await fetchAuthorizedFileBlob(attachment.url, true);
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = attachment.name || 'download';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

interface ChatAttachmentBubbleProps {
  attachment: ChatAttachment;
  isMine: boolean;
  onPreviewImage?: (attachment: ChatAttachment, blobUrl: string) => void;
}

export function ChatAttachmentBubble({
  attachment,
  isMine,
  onPreviewImage,
}: ChatAttachmentBubbleProps) {
  const isImage = attachment.kind === 'image';
  const { blobUrl, loading, error } = useAuthorizedBlobUrl(attachment.url, isImage);
  const [downloading, setDownloading] = useState(false);

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      await downloadAttachment(attachment);
    } finally {
      setDownloading(false);
    }
  };

  if (isImage) {
    return (
      <div className="mb-1 overflow-hidden rounded-md bg-black/5">
        {loading ? (
          <div className="flex h-44 w-56 items-center justify-center bg-[#E9EDEF] text-[#54656F] sm:w-64">
            <Loader2 className="h-6 w-6 animate-spin text-[#008069]" aria-hidden="true" />
          </div>
        ) : error || !blobUrl ? (
          <div className="flex h-36 w-56 flex-col items-center justify-center gap-1 bg-[#E9EDEF] px-3 text-center text-[12px] text-[#54656F]">
            <span>Photo unavailable</span>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onPreviewImage?.(attachment, blobUrl)}
            className="block w-full focus:outline-none"
            aria-label={`View photo ${attachment.name}`}
          >
            <img
              src={blobUrl}
              alt={attachment.name}
              className="max-h-64 w-full min-w-[180px] max-w-[260px] object-cover sm:max-w-[300px]"
            />
          </button>
        )}
      </div>
    );
  }

  const isPdf = attachment.kind === 'pdf';
  return (
    <button
      type="button"
      onClick={() => void handleDownload()}
      className={`mb-1 flex w-full min-w-[210px] max-w-[280px] items-center gap-2.5 rounded-md border px-2.5 py-2 text-left transition-colors ${
        isMine
          ? 'border-[#C2E7BD] bg-[#C9F2C2] hover:bg-[#BCEBB4]'
          : 'border-[#E9EDEF] bg-[#F5F6F6] hover:bg-[#EAECEE]'
      }`}
    >
      <div
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md ${
          isPdf ? 'bg-[#D93025] text-white' : 'bg-[#008069] text-white'
        }`}
      >
        {isPdf ? (
          <FileText className="h-5 w-5" aria-hidden="true" />
        ) : (
          <FileIcon className="h-5 w-5" aria-hidden="true" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-semibold text-[#111B21]">{attachment.name}</p>
        <p className="text-[11px] text-[#54656F] tabular-nums">
          {isPdf ? 'PDF' : 'FILE'} · {formatFileSize(attachment.sizeBytes)}
        </p>
      </div>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#54656F]">
        {downloading ? (
          <Loader2 className="h-4 w-4 animate-spin text-[#008069]" aria-hidden="true" />
        ) : (
          <Download className="h-4 w-4" aria-hidden="true" />
        )}
      </span>
    </button>
  );
}

interface ImageGridTileProps {
  attachment: ChatAttachment;
  onOpen: (attachment: ChatAttachment, blobUrl: string) => void;
}

export function MediaImageTile({ attachment, onOpen }: ImageGridTileProps) {
  const { blobUrl, loading } = useAuthorizedBlobUrl(attachment.url, true);
  return (
    <button
      type="button"
      onClick={() => blobUrl && onOpen(attachment, blobUrl)}
      className="relative aspect-square overflow-hidden rounded-lg bg-[#E9EDEF] focus:outline-none"
      aria-label={`Open ${attachment.name}`}
    >
      {loading || !blobUrl ? (
        <div className="flex h-full w-full items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-[#008069]" aria-hidden="true" />
        </div>
      ) : (
        <img src={blobUrl} alt={attachment.name} className="h-full w-full object-cover" />
      )}
    </button>
  );
}

interface ImageLightboxProps {
  item: { attachment: ChatAttachment; blobUrl: string } | null;
  onClose: () => void;
}

export function ImageLightbox({ item, onClose }: ImageLightboxProps) {
  const [downloading, setDownloading] = useState(false);

  if (!item) return null;

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await downloadAttachment(item.attachment);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0B141A] text-white"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Photo preview"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 bg-[#0B141A] px-3">
        <p className="truncate text-[14px] font-medium">{item.attachment.name}</p>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={downloading}
            aria-label="Download photo"
            className="flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15"
          >
            {downloading ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo preview"
            className="flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center overflow-hidden p-3">
        <img
          src={item.blobUrl}
          alt={item.attachment.name}
          className="max-h-full max-w-full rounded object-contain"
        />
      </div>
    </div>
  );
}
