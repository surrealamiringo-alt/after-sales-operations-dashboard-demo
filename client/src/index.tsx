import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import RoutesComponent from './app.tsx';
import './index.css';
import { Toaster } from '@client/src/components/ui/sonner';

createRoot(document.getElementById('root')!).render(
  <BrowserRouter><RoutesComponent /><Toaster /></BrowserRouter>
);
