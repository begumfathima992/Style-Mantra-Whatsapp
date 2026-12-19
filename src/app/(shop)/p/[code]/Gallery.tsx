"use client";
import { useState } from "react";
import Image from "next/image";

export function Gallery({ images, alt }: { images: string[]; alt: string }) {
  const [i, setI] = useState(0);
  if (images.length === 0) return <div className="aspect-[3/4] rounded-2xl bg-gray-100" />;
  return (
    <div className="space-y-2">
      <div className="relative aspect-[3/4] overflow-hidden rounded-2xl bg-gray-100">
        <Image src={images[i]!} alt={alt} fill sizes="(max-width: 768px) 100vw, 50vw" className="object-cover" priority />
      </div>
      {images.length > 1 && (
        <div className="flex gap-2 overflow-x-auto">
          {images.map((src, j) => (
            <button key={src} onClick={() => setI(j)} aria-label={`Photo ${j + 1}`}
              className={`relative h-20 w-16 shrink-0 overflow-hidden rounded-lg ${i === j ? "ring-2 ring-brand-600" : "opacity-70"}`}>
              <Image src={src} alt="" fill sizes="64px" className="object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
