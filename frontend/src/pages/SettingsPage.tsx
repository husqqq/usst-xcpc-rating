import React, { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { RefreshCw, Save } from 'lucide-react'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'

export function SettingsPage() {
  const { user, loading, refreshMe } = useAuth()
  const [cfHandle, setCfHandle] = useState('')
  const [atcoderHandle, setAtcoderHandle] = useState('')
  const [handleMsg, setHandleMsg] = useState<string | null>(null)
  const [handleErr, setHandleErr] = useState<string | null>(null)
  const [savingHandles, setSavingHandles] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [pwdMsg, setPwdMsg] = useState<string | null>(null)
  const [pwdErr, setPwdErr] = useState<string | null>(null)

  useEffect(() => {
    if (user) {
      setCfHandle(user.cf_handle || '')
      setAtcoderHandle(user.atcoder_handle || '')
    }
  }, [user])

  if (loading) return <div className="p-12 text-center text-sm text-slate-400">加载中...</div>
  if (!user) return <Navigate to="/login" replace />

  const handleSaveHandles = async (e: React.FormEvent) => {
    e.preventDefault()
    setHandleMsg(null)
    setHandleErr(null)
    setSavingHandles(true)
    try {
      await api.bindHandles({
        cf_handle: cfHandle.trim() || null,
        atcoder_handle: atcoderHandle.trim() || null,
        verify_online: true,
      })
      await refreshMe()
      setHandleMsg('绑定成功并已完成最新 Rating 同步！')
    } catch (err) {
      setHandleErr(err instanceof Error ? err.message : '绑定失败')
    } finally {
      setSavingHandles(false)
    }
  }

  const handleRefresh = async () => {
    setHandleMsg(null)
    setHandleErr(null)
    setRefreshing(true)
    try {
      await api.refreshExternal()
      setHandleMsg('Codeforces / AtCoder Rating 已刷新！')
    } catch (err) {
      setHandleErr(err instanceof Error ? err.message : '刷新失败')
    } finally {
      setRefreshing(false)
    }
  }

  const handleChangePwd = async (e: React.FormEvent) => {
    e.preventDefault()
    setPwdMsg(null)
    setPwdErr(null)
    try {
      await api.changePassword(oldPwd, newPwd)
      setOldPwd('')
      setNewPwd('')
      setPwdMsg('密码已修改')
    } catch (err) {
      setPwdErr(err instanceof Error ? err.message : '修改失败')
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold text-slate-900">个人设置</h1>

      {user.role === 'member' && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">绑定外部竞赛账号</h2>
              <p className="text-xs text-slate-500">绑定后会在个人主页展示你的 Codeforces / AtCoder Rating</p>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              立即刷新 Rating
            </button>
          </div>

          {handleMsg && (
            <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
              {handleMsg}
            </div>
          )}
          {handleErr && (
            <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {handleErr}
            </div>
          )}

          <form onSubmit={handleSaveHandles} className="space-y-4">
            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">Codeforces Handle</label>
              <input
                type="text"
                value={cfHandle}
                onChange={(e) => setCfHandle(e.target.value)}
                placeholder="留空则解绑"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">AtCoder Handle</label>
              <input
                type="text"
                value={atcoderHandle}
                onChange={(e) => setAtcoderHandle(e.target.value)}
                placeholder="留空则解绑"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={savingHandles}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {savingHandles ? '校验并同步中...' : '保存并同步'}
            </button>
          </form>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <h2 className="mb-4 text-base font-semibold text-slate-900">修改登录密码</h2>
        {pwdMsg && (
          <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
            {pwdMsg}
          </div>
        )}
        {pwdErr && (
          <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {pwdErr}
          </div>
        )}
        <form onSubmit={handleChangePwd} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">当前密码</label>
            <input
              type="password"
              required
              value={oldPwd}
              onChange={(e) => setOldPwd(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">新密码（至少 6 位）</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPwd}
              onChange={(e) => setNewPwd(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-900"
          >
            更新密码
          </button>
        </form>
      </div>
    </div>
  )
}
