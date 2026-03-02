"use client";
import React, { createContext, useState } from "react";

export const UserContext = createContext<Object | null>(null);

function UserProvider(props: any) {
  const [user, setUser] = useState<Object | null>(null);
  return (
    <UserContext.Provider value={{ user, setUser }}>
      {props.children}
    </UserContext.Provider>
  );
}

export default UserProvider;
