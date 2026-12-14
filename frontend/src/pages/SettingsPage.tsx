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

  if (loading) return <div className="p-16 text-center text-base text-[#86868B]">加载中...</div>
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
    <div className="mx-auto max-w-2xl space-y-8">
      <h1 className="text-3xl font-semibold tracking-tight text-[#1D1D1F] sm:text-4xl">个人设置</h1>

      {user.role === 'member' && (
        <div className="apple-card p-7">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold text-[#1D1D1F]">绑定外部竞赛账号</h2>
              <p className="mt-1 text-[15px] text-[#6E6E73]">
                绑定后会在个人主页展示你的 Codeforces / AtCoder Rating
              </p>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex h-10 items-center gap-2 rounded-full border border-black/10 bg-[#F5F5F7] px-4 text-sm font-medium text-[#1D1D1F] transition-colors hover:bg-black/[0.08] disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              立即刷新
            </button>
          </div>

          {handleMsg && (
            <div className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[15px] text-emerald-700">
              {handleMsg}
            </div>
          )}
          {handleErr && (
            <div className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[15px] text-rose-700">
              {handleErr}
            </div>
          )}

          <form onSubmit={handleSaveHandles} className="space-y-5">
            <div>
              <label className="mb-2 block text-[15px] font-medium text-[#1D1D1F]">Codeforces Handle</label>
              <input
                type="text"
                value={cfHandle}
                onChange={(e) => setCfHandle(e.target.value)}
                placeholder="留空则解绑"
                className="h-12 w-full rounded-2xl border border-black/15 bg-[#FAFAFC] px-4 text-base focus:border-[#0071E3] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-2 block text-[15px] font-medium text-[#1D1D1F]">AtCoder Handle</label>
              <input
                type="text"
                value={atcoderHandle}
                onChange={(e) => setAtcoderHandle(e.target.value)}
                placeholder="留空则解绑"
                className="h-12 w-full rounded-2xl border border-black/15 bg-[#FAFAFC] px-4 text-base focus:border-[#0071E3] focus:bg-white focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={savingHandles}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0071E3] px-6 text-[15px] font-medium text-white shadow-xs hover:bg-[#0077ED] disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {savingHandles ? '校验并同步中...' : '保存并同步'}
            </button>
          </form>
        </div>
      )}

      <div className="apple-card p-7">
        <h2 className="mb-5 text-xl font-semibold text-[#1D1D1F]">修改登录密码</h2>
        {pwdMsg && (
          <div className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[15px] text-emerald-700">
            {pwdMsg}
          </div>
        )}
        {pwdErr && (
          <div className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[15px] text-rose-700">
            {pwdErr}
          </div>
        )}
        <form onSubmit={handleChangePwd} className="space-y-5">
          <div>
            <label className="mb-2 block text-[15px] font-medium text-[#1D1D1F]">当前密码</label>
            <input
              type="password"
              required
              value={oldPwd}
              onChange={(e) => setOldPwd(e.target.value)}
              className="h-12 w-full rounded-2xl border border-black/15 bg-[#FAFAFC] px-4 text-base focus:border-[#0071E3] focus:bg-white focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-2 block text-[15px] font-medium text-[#1D1D1F]">新密码（至少 6 位）</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPwd}
              onChange={(e) => setNewPwd(e.target.value)}
              className="h-12 w-full rounded-2xl border border-black/15 bg-[#FAFAFC] px-4 text-base focus:border-[#0071E3] focus:bg-white focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="h-11 rounded-full bg-[#1D1D1F] px-6 text-[15px] font-medium text-white hover:bg-black"
          >
            更新密码
          </button>
        </form>
      </div>
    </div>
  )
}
