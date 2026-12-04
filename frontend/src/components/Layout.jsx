import React from 'react';
import { Outlet } from 'react-router-dom';
import Header from './Header';
import Sidebar from './Sidebar';
import MobileNav from './MobileNav';

export default function Layout({ headerTitle, headerSubtitle }) {
  return (
    <div className="bg-surface font-body-md text-on-surface antialiased min-h-screen relative w-full overflow-x-hidden">
      <Sidebar />
      <div className="flex flex-col min-h-screen relative w-full md:w-[calc(100%-260px)] md:ml-[260px] min-w-0">
        <Header title={headerTitle} subtitle={headerSubtitle} />
        <main className="flex-1 flex flex-col relative w-full pt-16 pb-20 md:pb-0 bg-surface min-w-0 overflow-x-hidden">
          <Outlet />
        </main>
      </div>

      <MobileNav />
    </div>
  );
}
