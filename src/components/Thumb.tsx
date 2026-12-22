import { useEffect, useRef, useState } from 'preact/hooks';
import { db } from '../lib/db';

/**
 * Миниатюры журнала: блоб грузится из photos только когда строка реально
 * видна (IntersectionObserver). Список из 100+ карточек не тянет все фото
 * разом, а object URL переиспользуется между перерисовками.
 */
const urlCache = new Map<string, string>();

function cached(photoId: string): string | null {
  return urlCache.get(photoId) ?? null;
}

async function loadThumb(photoId: string): Promise<string | null> {
  const known = cached(photoId);
  if (known) return known;
  const photo = await db.photos.get(photoId);
  if (!photo?.blob) return null;
  const url = URL.createObjectURL(photo.blob);
  urlCache.set(photoId, url);
  return url;
}

/** Сбросить кэш (например, после очистки журнала). */
export function clearThumbCache(): void {
  for (const url of urlCache.values()) URL.revokeObjectURL(url);
  urlCache.clear();
}

export function Thumb({ photoId, alt }: { photoId?: string; alt: string }) {
  const holder = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string | null>(() => (photoId ? cached(photoId) : null));

  useEffect(() => {
    if (!photoId) {
      setUrl(null);
      return;
    }
    const known = cached(photoId);
    if (known) {
      setUrl(known);
      return;
    }
    setUrl(null);
    let alive = true;
    let observer: IntersectionObserver | null = null;

    const load = () => {
      void loadThumb(photoId)
        .then((next) => {
          if (alive && next) setUrl(next);
        })
        .catch(() => {
          // Фото могло быть удалено — оставляем заглушку
        });
    };

    const node = holder.current;
    if (node && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer?.disconnect();
            observer = null;
            load();
          }
        },
        { rootMargin: '240px 0px' }
      );
      observer.observe(node);
    } else {
      load();
    }

    return () => {
      alive = false;
      observer?.disconnect();
    };
  }, [photoId]);

  return (
    <span class="journal-thumb" ref={holder} aria-hidden={url ? undefined : true}>
      {url ? (
        <img src={url} alt={alt} loading="lazy" decoding="async" />
      ) : (
        <span class="journal-thumb-empty" aria-hidden="true">
          ✦
        </span>
      )}
    </span>
  );
}
