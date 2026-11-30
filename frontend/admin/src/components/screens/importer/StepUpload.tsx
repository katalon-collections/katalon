// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ImportMapping, UploadResult } from '../../../api/client'
import { Upload } from '../../ui/Icons'
import { LoadMappingModal } from '../../importer/LoadMappingModal'
import { cellText, headerLabel } from './headerLabel'
import { readProfileFile } from './profileUtils'
import type { ImportProfile } from './types'

interface Props {
  uploaded: UploadResult | null
  uploading: boolean
  uploadErr: string | null
  needsReupload?: boolean
  onFile: (files: File | File[]) => void
  onProfileLoaded?: (profile: ImportProfile) => void
  recordType?: string
  onSavedMappingLoaded?: (saved: ImportMapping) => void
}

export function StepUpload({ uploaded, uploading, uploadErr, needsReupload, onFile, onProfileLoaded, recordType, onSavedMappingLoaded }: Props) {
  const { t } = useTranslation('stepUpload')
  const [over, setOver] = useState(false)
  const [showLoadModal, setShowLoadModal] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const profileRef = useRef<HTMLInputElement>(null)
  const [profileErr, setProfileErr] = useState<string | null>(null)
  const [dropErr, setDropErr] = useState<string | null>(null)

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setOver(false)
    // Reject dropped folders early: a folder isn't readable as file content and
    // would otherwise fail deep inside fetch() with an opaque "Failed to fetch".
    const items = Array.from(e.dataTransfer.items ?? [])
    const hasDirectory = items.some(it => {
      const entry = it.webkitGetAsEntry?.()
      return entry != null && entry.isDirectory
    })
    if (hasDirectory) {
      setDropErr(t('folderDropNotSupported'))
      return
    }
    setDropErr(null)
    const fs = Array.from(e.dataTransfer.files ?? [])
    if (fs.length === 1) onFile(fs[0])
    else if (fs.length > 1) onFile(fs)
  }

  async function handleProfileFile(file: File) {
    setProfileErr(null)
    let profile: ImportProfile
    try {
      profile = await readProfileFile(file)
    } catch (err) {
      setProfileErr(t((err as Error).message))
      return
    }
    onProfileLoaded?.(profile)
  }

  return (
    <>
      {needsReupload && (
        <div style={{
          marginBottom: 16, padding: '10px 14px', background: '#fefce8',
          border: '1px solid #fde047', borderRadius: 8, fontSize: 13, color: '#854d0e',
        }}>
          {t('reuploadNotice')}
        </div>
      )}
      <div
        className={`dz${over ? ' over' : ''}`}
        onDragOver={e => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={handleDrop}
        onClick={() => fileRef.current?.click()}
      >
        <div className="ic"><Upload size={40} /></div>
        {uploading
          ? <div style={{ fontWeight: 600 }}>{t('loading')}</div>
          : <>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>{t('dropOrClick')}</div>
              <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>{t('fileTypeHint')}</div>
            </>
        }
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.tsv,.xlsx,.xml,.mrc,.marc,.mrk,.pp,.pica,.plain,.norm,.alg,.adt,.cdt,.dat,.txt"
          multiple
          style={{ display: 'none' }}
          onChange={e => { const fs = Array.from(e.target.files ?? []); if (fs.length === 1) onFile(fs[0]); else if (fs.length > 1) onFile(fs); e.target.value = '' }}
        />
      </div>

      {uploadErr && <div style={{ marginTop: 12, color: '#dc2626', fontSize: 13 }}>{uploadErr}</div>}
      {dropErr && <div style={{ marginTop: 12, color: '#dc2626', fontSize: 13 }}>{dropErr}</div>}

      {uploaded && (onProfileLoaded || onSavedMappingLoaded) && (
        <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {onSavedMappingLoaded && (
            <button
              className="btn sm gh"
              type="button"
              onClick={() => setShowLoadModal(true)}
            >
              {t('loadTemplateButton', 'Vorlage aus Datenbank laden')}
            </button>
          )}
          {onProfileLoaded && (
            <>
              <button
                className="btn sm gh"
                type="button"
                onClick={() => profileRef.current?.click()}
              >{t('loadProfileButton')}</button>
              <input
                ref={profileRef}
                type="file"
                accept=".json"
                style={{ display: 'none' }}
                onChange={e => { const f = e.target.files?.[0]; if (f) handleProfileFile(f); e.target.value = '' }}
              />
            </>
          )}
          {profileErr && <span style={{ fontSize: 12, color: '#dc2626' }}>{profileErr}</span>}
        </div>
      )}

      {onSavedMappingLoaded && (
        <LoadMappingModal
          isOpen={showLoadModal}
          onClose={() => setShowLoadModal(false)}
          recordType={recordType ?? 'object'}
          onSelect={saved => {
            onSavedMappingLoaded(saved)
          }}
        />
      )}

      {/* After a reload the remembered preview belongs to a file that is gone: hide it. */}
      {uploaded && !needsReupload && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="hd">
            {t('previewSummary', { rows: uploaded.row_count, columns: uploaded.headers.length })}
          </div>
          <div className="bd" style={{ overflow: 'auto' }}>
            <table className="tbl" style={{ fontSize: 12, tableLayout: 'auto', width: 'max-content', minWidth: '100%' }}>
              <thead>
                <tr>{uploaded.headers.map(h => <th key={h} title={h} style={{ minWidth: 160, maxWidth: 280 }}>{headerLabel(h)}</th>)}</tr>
              </thead>
              <tbody>
                {uploaded.preview.map((row, i) => (
                  <tr key={i}>
                    {uploaded.headers.map(h => (
                      <td key={h} style={{ minWidth: 160, maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {cellText(row[h])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  )
}
