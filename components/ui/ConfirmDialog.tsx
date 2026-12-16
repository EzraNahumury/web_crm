'use client';
import React from 'react';
import { Modal, ModalFooter } from './Modal';
import { Button } from './Button';

/* ConfirmDialog seragam — dibangun di atas Modal + Button. */

export function ConfirmDialog({
  open, title, message, confirmLabel = 'Ya, Lanjut', cancelLabel = 'Batal', tone = 'danger', onConfirm, onCancel,
}: {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open={open} onClose={onCancel} size="sm">
      <div className="p-6">
        <h3 className="text-base font-bold text-[var(--text)]">{title}</h3>
        <div className="text-sm text-[var(--text-muted)] mt-1.5">{message}</div>
      </div>
      <ModalFooter>
        <Button variant="secondary" onClick={onCancel}>{cancelLabel}</Button>
        <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm}>{confirmLabel}</Button>
      </ModalFooter>
    </Modal>
  );
}
