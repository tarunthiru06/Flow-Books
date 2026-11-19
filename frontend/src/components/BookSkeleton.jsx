import React from 'react';

export default function BookSkeleton() {
  return (
    <div className="flex flex-col gap-2 w-full animate-pulse">
      {/* Cover Placeholder */}
      <div className="relative w-full aspect-[2/3] rounded-md bg-outline-variant/30 overflow-hidden shadow-sm"></div>
      
      {/* Metadata Placeholders */}
      <div className="flex flex-col gap-2 mt-1 px-0.5">
        {/* Rating / Year Line */}
        <div className="h-3 w-1/3 bg-outline-variant/30 rounded-sm"></div>
        {/* Title Line */}
        <div className="h-4 w-[90%] bg-outline-variant/50 rounded-sm"></div>
        {/* Author Line */}
        <div className="h-3 w-2/3 bg-outline-variant/30 rounded-sm"></div>
        {/* Badges / Buttons Line */}
        <div className="flex items-center justify-between pt-1">
          <div className="h-3 w-1/4 bg-outline-variant/30 rounded-sm"></div>
          <div className="h-5 w-1/4 bg-outline-variant/50 rounded-md"></div>
        </div>
      </div>
    </div>
  );
}
