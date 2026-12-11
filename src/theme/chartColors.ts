import { useTheme } from './ThemeProvider'

/** Chart colours, each step checked against its own page colour (the orange and purple are a touch different on dark). */
export function useChartColors() {
  const { resolved } = useTheme()
  return resolved === 'dark'
    ? { blue: '#2a78d6', orange: '#dc5a28', green: '#1baf7a', purple: '#7462e0' }
    : { blue: '#2a78d6', orange: '#eb6834', green: '#1baf7a', purple: '#6250d6' }
}
