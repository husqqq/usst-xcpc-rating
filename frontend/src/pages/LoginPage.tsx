import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

export function LoginPage() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      const user = await login(username.trim(), password)
      if (user.role === 'admin') {
        navigate('/admin')
      } else {
        navigate('/settings')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="apple-card mx-auto mt-10 max-w-lg p-8 sm:p-10">
      <div className="mb-8 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0071E3]/10 text-[#0071E3]">
          <Lock className="h-7 w-7" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#1D1D1F] sm:text-3xl">
          登录 USST XCPC Rating
        </h1>
        <p className="mt-2 text-[15px] text-[#6E6E73]">
          本系统不开放自助注册，请使用管理员下发的学号与密码登录
        </p>
      </div>

      {error && (
        <div className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[15px] text-rose-700">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label className="mb-2 block text-[15px] font-medium text-[#1D1D1F]">学号</label>
          <input
            type="text"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="请输入学号"
            className="h-12 w-full rounded-2xl border border-black/15 bg-[#FAFAFC] px-4 text-base text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-2 block text-[15px] font-medium text-[#1D1D1F]">密码</label>
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="请输入密码"
            className="h-12 w-full rounded-2xl border border-black/15 bg-[#FAFAFC] px-4 text-base text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="h-12 w-full rounded-full bg-[#0071E3] text-base font-semibold text-white shadow-xs transition-all hover:bg-[#0077ED] active:scale-[0.99] disabled:opacity-50"
        >
          {submitting ? '登录中...' : '登录'}
        </button>
      </form>
    </div>
  )
}
