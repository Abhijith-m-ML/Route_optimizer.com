import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

export const PublicOnlyRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-slate-100">
        <img
          src="/logo.png"
          alt="Vazhikatti"
          className="w-14 h-14 rounded-2xl object-contain shadow-2xl shadow-indigo-950/60 mb-3 animate-pulse"
        />
        <p className="text-xs font-semibold tracking-wide text-slate-400">Loading Vazhikatti...</p>
      </div>
    );
  }

  if (user) {
    // Redirect authenticated users away from auth forms to their target or dashboard
    const destination = (location.state as { from?: { pathname: string } })?.from?.pathname || '/dashboard';
    return <Navigate to={destination} replace />;
  }

  return <>{children}</>;
};
