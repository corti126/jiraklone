'use client';

import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { useAuthContext } from './AuthContext';
import { API_BASE_URL } from '../lib/config';

// Tipos para el contexto de workspace
interface Workspace {
  id: string;
  name: string;
  description?: string;
  avatar_url?: string;
  color?: string;
}

interface Member {
  id: string;
  user_id: string;
  workspace_id: string;
  role: 'owner' | 'admin' | 'member' | 'guest';
}

interface WorkspaceContextType {
  activeWorkspace: Workspace | null;
  member: Member | null;
  workspaces: Workspace[];
  isLoading: boolean;
  setWorkspace: (workspace: Workspace) => void;
  addWorkspace: (workspace: Workspace) => Promise<void>;
  updateWorkspace: (id: string, data: Partial<Workspace>) => Promise<void>;
  removeWorkspace: (id: string) => Promise<void>;
  refreshWorkspaces: () => void;
}

const WorkspaceContext = createContext<WorkspaceContextType | undefined>(undefined);


export function WorkspaceProvider({ children }: { children: ReactNode }) {
  // Token de la sesión de Supabase (gestionada por supabase-js en AuthContext).
  const { token } = useAuthContext();
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [member, setMember] = useState<Member | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Cargar workspace activo del localStorage al iniciar
  useEffect(() => {
    const storedWorkspaceId = localStorage.getItem('active-workspace-id');
    if (storedWorkspaceId) {
      setActiveWorkspace(findWorkspaceById(storedWorkspaceId));
      loadMemberInfo(storedWorkspaceId);
    }
    setIsLoading(false);
  }, []);

  // Función para encontrar workspace por ID (simulado - en producción se llama al backend)
  function findWorkspaceById(id: string): Workspace | null {
    const workspace = workspaces.find((w) => w.id === id) || null;
    return workspace || null;
  }

  // Cargar información de miembro del backend (simulado)
  async function loadMemberInfo(workspaceId: string) {
    try {
      if (!token) return;
      const response = await fetch(`${API_BASE_URL}/api/workspaces/${workspaceId}/members/me`, {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

      if (response.ok) {
        const data = await response.json();
        setMember(data.member);
      } else if (response.status !== 404) { // 404 es OK si no eres miembro aún
        console.error('Error cargando info de miembro:', response.statusText);
      }
    } catch (error) {
      console.error('Error cargando información de miembro:', error);
    }
  }

  // Setear workspace activo
  const setWorkspace = (workspace: Workspace) => {
    setActiveWorkspace(workspace);
    localStorage.setItem('active-workspace-id', workspace.id);
  };

  // Obtener todos los workspaces (simulado - en producción llamar al backend)
  const refreshWorkspaces = async () => {
    setIsLoading(true);
    try {
      if (!token) return;
      const response = await fetch(`${API_BASE_URL}/api/workspaces`, {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

      if (response.ok) {
        const data = await response.json();
        setWorkspaces(data.workspaces || []);
      } else {
        console.error('Error obteniendo workspaces:', response.statusText);
      }
    } catch (error) {
      console.error('Error obteniendo workspaces:', error);
    } finally {
      setIsLoading(false);
    }
  };

  // Valor del contexto
  const value = {
    activeWorkspace,
    member,
    workspaces,
    isLoading,
    setWorkspace,
    addWorkspace: refreshWorkspaces, // Placeholder - implementar real después
    updateWorkspace: refreshWorkspaces, // Placeholder
    removeWorkspace: refreshWorkspaces, // Placeholder
    refreshWorkspaces,
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspaceContext() {
  const context = useContext(WorkspaceContext);
  if (context === undefined) {
    throw new Error('useWorkspaceContext must be used within a WorkspaceProvider');
  }
  return context;
}