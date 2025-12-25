import { createContext, useState } from "react";

export const ThemeContext = createContext("default");

export function ThemeProvider({ children }) {
  const [currentTheme, setCurrentTheme] = useState("default");
  return (
    <ThemeContext.Provider value={{ currentTheme, setCurrentTheme }}>
      <div id="root" className={currentTheme}>
        {children}
      </div>
    </ThemeContext.Provider>
  );
}
