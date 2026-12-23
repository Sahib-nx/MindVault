"use client";

import * as React from "react";

import type { Collection, RecentSearch, Tag } from "@/types";

/**
 * Client library context for the authenticated app.
 *
 * Resources, collections and tags live in Supabase. The collections and tags
 * lists come from the protected layout (refreshed on every server refresh).
 * Splitting read-only library data into its own context ensures resource cards
 * do not re-render whenever a dialog opens/closes or recent searches change.
 */

interface LibraryDataContextValue {
  collections: Collection[];
  tags: Tag[];
  getCollection: (id: string | null) => Collection | undefined;
}

interface LibraryContextValue extends LibraryDataContextValue {
  recentSearches: RecentSearch[];
  saveDialogOpen: boolean;
  saveDialogCollectionId: string | null;
  createCollectionOpen: boolean;
  openSaveDialog: (collectionId?: string | null) => void;
  closeSaveDialog: () => void;
  openCreateCollection: () => void;
  closeCreateCollection: () => void;
  addRecentSearch: (query: string) => void;
  removeRecentSearch: (id: string) => void;
  clearRecentSearches: () => void;
}

const RECENT_SEARCHES_KEY = "mindvault.recent-searches.v1";

const LibraryDataContext = React.createContext<LibraryDataContextValue | null>(null);
const LibraryContext = React.createContext<LibraryContextValue | null>(null);

function loadRecentSearches(): RecentSearch[] {
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is RecentSearch =>
          Boolean(entry) &&
          typeof (entry as RecentSearch).id === "string" &&
          typeof (entry as RecentSearch).query === "string" &&
          typeof (entry as RecentSearch).searchedAt === "string",
      )
      .slice(0, 6);
  } catch {
    return [];
  }
}

function makeId() {
  return `rs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function LibraryProvider({
  children,
  collections,
  tags,
}: {
  children: React.ReactNode;
  collections: Collection[];
  tags: Tag[];
}) {
  const [recentSearches, setRecentSearches] = React.useState<RecentSearch[]>([]);
  const [recentLoaded, setRecentLoaded] = React.useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = React.useState(false);
  const [saveDialogCollectionId, setSaveDialogCollectionId] = React.useState<string | null>(null);
  const [createCollectionOpen, setCreateCollectionOpen] = React.useState(false);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRecentSearches(loadRecentSearches());
    setRecentLoaded(true);
  }, []);

  React.useEffect(() => {
    if (!recentLoaded) return;
    try {
      window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(recentSearches));
    } catch {
      // Storage can be unavailable (private mode, quota). Searches still work in memory.
    }
  }, [recentLoaded, recentSearches]);

  const getCollection = React.useCallback(
    (id: string | null) =>
      id ? collections.find((collection) => collection.id === id) : undefined,
    [collections],
  );

  const addRecentSearch = React.useCallback((query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setRecentSearches((current) => {
      const withoutDuplicate = current.filter(
        (entry) => entry.query.toLowerCase() !== trimmed.toLowerCase(),
      );
      const next: RecentSearch = {
        id: makeId(),
        query: trimmed,
        searchedAt: new Date().toISOString(),
      };
      return [next, ...withoutDuplicate].slice(0, 6);
    });
  }, []);

  const removeRecentSearch = React.useCallback((id: string) => {
    setRecentSearches((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const clearRecentSearches = React.useCallback(() => setRecentSearches([]), []);

  const openSaveDialog = React.useCallback((collectionId?: string | null) => {
    setSaveDialogCollectionId(collectionId ?? null);
    setSaveDialogOpen(true);
  }, []);

  const closeSaveDialog = React.useCallback(() => {
    setSaveDialogOpen(false);
    setSaveDialogCollectionId(null);
  }, []);

  const dataValue = React.useMemo<LibraryDataContextValue>(
    () => ({
      collections,
      tags,
      getCollection,
    }),
    [collections, tags, getCollection],
  );

  const openCreateCollection = React.useCallback(() => setCreateCollectionOpen(true), []);
  const closeCreateCollection = React.useCallback(() => setCreateCollectionOpen(false), []);

  const value = React.useMemo<LibraryContextValue>(
    () => ({
      collections,
      tags,
      recentSearches,
      saveDialogOpen,
      saveDialogCollectionId,
      createCollectionOpen,
      openSaveDialog,
      closeSaveDialog,
      openCreateCollection,
      closeCreateCollection,
      addRecentSearch,
      removeRecentSearch,
      clearRecentSearches,
      getCollection,
    }),
    [
      collections,
      tags,
      recentSearches,
      saveDialogOpen,
      saveDialogCollectionId,
      createCollectionOpen,
      openSaveDialog,
      closeSaveDialog,
      openCreateCollection,
      closeCreateCollection,
      addRecentSearch,
      removeRecentSearch,
      clearRecentSearches,
      getCollection,
    ],
  );

  return (
    <LibraryDataContext.Provider value={dataValue}>
      <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>
    </LibraryDataContext.Provider>
  );
}

/** Subscribes only to collections/tags so cards avoid re-rendering on dialog toggles. */
export function useLibraryData() {
  const context = React.useContext(LibraryDataContext);
  if (!context) {
    throw new Error("useLibraryData must be used inside <LibraryProvider>.");
  }
  return context;
}

export function useLibrary() {
  const context = React.useContext(LibraryContext);
  if (!context) {
    throw new Error("useLibrary must be used inside <LibraryProvider>.");
  }
  return context;
}
