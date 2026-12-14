"use client";

import { usePathname, useRouter } from "next/navigation";
import MobileLayout from "@/components/MobileLayout/MobileLayout";

export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();

  // Determine title and header action based on path
  let title = "Chats";
  let headerAction: { icon: string; onClick: () => void; title?: string; color?: string; badge?: string } | { icon: string; onClick: () => void; title?: string; color?: string; badge?: string }[] | undefined;

  if (pathname === "/app/admin") {
    title = "Live Visitors";
  } else if (pathname === "/app/users") {
    title = "Users";
  } else if (pathname === "/app/active-users") {
    title = "Active Users";
  } else if (pathname === "/app/friends") {
    title = "Friends";
  } else if (pathname === "/app/groups") {
    title = "Groups";
    headerAction = {
      icon: "fad fa-users",
      badge: "+",
      title: "Create new group",
      color: "#ffffff",
      onClick: () => window.dispatchEvent(new CustomEvent('chatr:new-group')),
    };
  } else if (pathname === "/app/updates") {
    title = "Updates";
  } else if (pathname === "/app/test") {
    title = "Test Lab";
  } else if (pathname === "/app/profile") {
    title = "Profile";
  } else if (pathname === "/app/settings") {
    title = "Settings";
  } else {
    // Chats page — compose + create group
    headerAction = [
      {
        icon: "fad fa-users",
        badge: "+",
        title: "Create new group",
        color: "#ffffff",
        onClick: () => window.dispatchEvent(new CustomEvent('chatr:new-group')),
      },
      {
        icon: "far fa-pen-to-square",
        title: "New message",
        onClick: () => window.dispatchEvent(new CustomEvent('chatr:compose')),
      },
    ];
  }

  const isAdmin = ["/app/admin", "/app/users", "/app/active-users"].includes(pathname);

  return (
    <MobileLayout
      title={title}
      headerAction={headerAction}
      hideBottomNav={isAdmin}
      onBack={isAdmin ? () => router.push('/app') : undefined}
    >
      {children}
    </MobileLayout>
  );
}
