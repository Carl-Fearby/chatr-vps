'use client';

import { useEffect } from 'react';
import styles from './Lightbox.module.css';

export type LightboxMediaType = 'image' | 'video' | 'audio' | 'pdf' | 'file';

interface LightboxProps {
  imageUrl: string;
  imageName?: string;
  isOpen: boolean;
  onClose: () => void;
  mediaType?: LightboxMediaType;
}

export default function Lightbox({ imageUrl, imageName, isOpen, onClose, mediaType = 'image' }: LightboxProps) {

  // Handle escape key to close
  useEffect(() => {
    if (!isOpen) return;

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('keydown', handleEscape);
    // Prevent body scroll when lightbox is open
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', handleEscape);
      document.body.style.overflow = 'unset';
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className={styles.overlay} onClick={onClose} role="dialog" aria-modal="true" aria-label={imageName || 'Attachment preview'}>
      {/* Close button */}
      <button onClick={onClose} className={styles.closeBtn} aria-label="Close lightbox">
        ✕
      </button>

      {/* Attachment name */}
      {imageName && (
        <div className={styles.imageName}>{imageName}</div>
      )}

      {mediaType === 'image' && (
        <img
          src={imageUrl}
          alt={imageName || 'Full size image'}
          onClick={(e) => e.stopPropagation()}
          className={styles.image}
        />
      )}

      {mediaType === 'video' && (
        <video
          src={imageUrl}
          controls
          autoPlay
          playsInline
          onClick={(e) => e.stopPropagation()}
          className={styles.video}
        />
      )}

      {mediaType === 'audio' && (
        <div className={styles.audioWrap} onClick={(e) => e.stopPropagation()}>
          <i className="fas fa-headphones" aria-hidden="true" />
          <audio src={imageUrl} controls autoPlay className={styles.audio} />
        </div>
      )}

      {mediaType === 'pdf' && (
        <iframe
          src={imageUrl}
          title={imageName || 'PDF attachment'}
          onClick={(e) => e.stopPropagation()}
          className={styles.document}
        />
      )}

      {mediaType === 'file' && (
        <div className={styles.fileCard} onClick={(e) => e.stopPropagation()}>
          <i className="fas fa-paperclip" aria-hidden="true" />
          <div className={styles.fileCardName}>{imageName || 'Attachment'}</div>
          <a
            href={imageUrl}
            target="_blank"
            rel="noopener noreferrer"
            download={imageName || undefined}
            className={styles.fileDownload}
          >
            Download file
          </a>
        </div>
      )}

      {/* Instructions */}
      <div className={styles.instructions}>
        Click anywhere or press ESC to close
      </div>
    </div>
  );
}
