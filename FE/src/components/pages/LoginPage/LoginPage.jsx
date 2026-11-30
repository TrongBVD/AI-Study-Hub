import { useState, useEffect } from "react";
import { showPopupAlert } from "../../common/ActionPopup/actionPopupService.js";
import axios from "axios";
import FormInput from "../../common/FormInput/FormInput.jsx";
import { GoogleLogin, GoogleOAuthProvider } from "@react-oauth/google";
import { HiOutlineFingerPrint } from "react-icons/hi2";
import api, { refreshAccessToken } from "../../../utils/api.js";
import { useNavigate } from "react-router-dom";
import {
  clearStoredSession,
  getAccessToken,
  getStoredRole,
  isTokenValid,
  storeAuthSession,
} from "../../../utils/authToken";
import "./LoginPage.css";

const GOOGLE_CLIENT_ID = String(
  import.meta.env.VITE_GOOGLE_CLIENT_ID ||
    "816282057609-4clrdj4f4mp1jh72m40ffaf04fne6vhe.apps.googleusercontent.com",
)
  .trim()
  .replace(/^["']|["']$/g, "");

function getAuthenticatedHomePath() {
  return getStoredRole() === "SYSTEM_ADMIN"
    ? "/admin/dashboard"
    : "/dashboard/home";
}

function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loginNotice, setLoginNotice] = useState(null);
  const navigate = useNavigate();

  useEffect(() => {
    let isMounted = true;
    const token = getAccessToken();
    const shouldRestoreRememberedSession =
      localStorage.getItem("rememberMe") === "true";

    if (isTokenValid(token)) {
      navigate(getAuthenticatedHomePath(), { replace: true });
    } else if (shouldRestoreRememberedSession) {
      refreshAccessToken()
        .then(() => {
          if (isMounted) navigate(getAuthenticatedHomePath(), { replace: true });
        })
        .catch(() => {
          // Nếu token đã hết hạn, dọn dẹp vùng nhớ tránh bị loop hoặc tự động log in lỗi
          if (!isTokenValid(getAccessToken())) {
            clearStoredSession();
          }
        });
    } else {
      // Visiting the login page must not silently restore an old cookie.
      // This lets the user deliberately choose a different account.
      axios
        .post(
          `${api.defaults.baseURL || "http://localhost:5000/api"}/auth/logout`,
          {},
          { withCredentials: true },
        )
        .catch(() => {
          // The local login screen should remain usable if the backend is offline.
        });
      clearStoredSession();
    }

    return () => {
      isMounted = false;
    };
  }, [navigate]);

  function extractAccessToken(responseData) {
    return (
      responseData?.accessToken ||
      responseData?.token ||
      responseData?.data?.accessToken ||
      responseData?.data?.token ||
      responseData?.data?.user?.accessToken ||
      responseData?.data?.profile?.accessToken
    );
  }

  function extractUserInfo(responseData) {
    return (
      responseData?.user ||
      responseData?.profile ||
      responseData?.data?.user ||
      responseData?.data?.profile ||
      responseData?.data
    );
  }

  function saveLoginData(responseData, shouldRemember = false) {
    const accessToken = extractAccessToken(responseData);

    if (!accessToken) {
      console.log("Login response:", responseData);
      showPopupAlert("Login succeeded but no token was returned.");
      return false;
    }

    // Xóa sạch Local Storage cũ để tránh xung đột dữ liệu chéo giữa các tài khoản
    const user = extractUserInfo(responseData);
    storeAuthSession({ accessToken, user, rememberMe: shouldRemember });

    return user || {};
  }

  // --- HÀM XỬ LÝ ĐĂNG NHẬP CHO GUEST ---
  const handleGuestLogin = async () => {
    // 1. Dọn dẹp session cookie của tài khoản cũ trên Backend
    try {
      await axios.post(
        `${api.defaults.baseURL || "http://localhost:5000/api"}/auth/logout`,
        {},
        { withCredentials: true },
      );
    } catch (err) {
      console.warn("Failed to clear backend session cookie for guest:", err);
    }

    // 2. Xóa sạch Local Storage để tránh chồng lấp dữ liệu cũ
    clearStoredSession();

    // Guest is a restricted client-side mode. It intentionally has no access
    // token and may only use anonymous public endpoints.
    const guestUser = {
      _id: "guest_" + Date.now(),
      role: "GUEST", // Differentiate role for permissions
      username: "GuestUser",
      display_name: "Guest",
      email: "guest@studyhub.local",
    };

    // Store in LocalStorage
    storeAuthSession({
      accessToken: null,
      user: guestUser,
      rememberMe: false,
    });

    // Redirect to home page
    navigate("/dashboard/home", { replace: true });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    const trimmedUsername = username.trim();
    setLoginNotice(null);

    if (!trimmedUsername || !password) {
      setLoginNotice({
        type: "warning",
        title: "Missing Login Credentials",
        message: "Please enter both Username/Email and Password.",
      });
      return;
    }

    try {
      const res = await api.post("/auth/login", {
        username: trimmedUsername,
        email: trimmedUsername,
        login: trimmedUsername,
        password,
        rememberMe: false,
      });

      const user = saveLoginData(res.data);

      if (!user) return;

      if (getStoredRole() === "SYSTEM_ADMIN") {
        navigate("/admin/dashboard", { replace: true });
      } else {
        navigate("/dashboard/home", { replace: true });
      }
    } catch (error) {
      console.error("Login error:", error);

      const backendMessage =
        error.response?.data?.message ||
        error.response?.data?.error ||
        "Login failed. Please check your username/password.";

      const hasInvalidCredentials =
        error.response?.status === 401 &&
        (error.response?.data?.code === "WRONG_PASSWORD" ||
          backendMessage.toLowerCase().includes("account does not exist"));

      setLoginNotice({
        type: "error",
        title: hasInvalidCredentials
          ? "Incorrect username or password"
          : "Login Failed",
        message: hasInvalidCredentials
          ? "Please check your username and password and try again."
          : backendMessage,
      });
    }
  };

  const handleGoogleSuccess = async (credentialResponse) => {
    try {
      const googleToken = credentialResponse.credential;

      if (!googleToken) {
        showPopupAlert("Google login failed: missing Google token.");
        return;
      }

      const res = await api.post("/auth/google", {
        token: googleToken,
        rememberMe: false,
      });

      const responseData = res.data?.data || res.data;

      if (responseData?.requiresOTP) {
        navigate("/verify-otp", {
          state: {
            email: responseData.email,
          },
        });

        return;
      }

      const user = saveLoginData(res.data);

      if (!user) return;

      if (getStoredRole() === "SYSTEM_ADMIN") {
        navigate("/admin/dashboard", { replace: true });
      } else {
        navigate("/dashboard/home", { replace: true });
      }
    } catch (error) {
      console.error("Google backend authentication error:", error);

      const errorMsg =
        error.response?.data?.message ||
        error.response?.data?.error ||
        "Google login failed. Please try again.";

      showPopupAlert(errorMsg);
    }
  };

  const handleGoogleError = () => {
    console.log("User closed popup or Google error occurred");
    showPopupAlert("Google login was cancelled or failed.");
  };

  return (
    <div className="login_page">
      <form className="login_form login_form--main" onSubmit={handleSubmit}>
        <div className="login_heading">
          <p className="login_title login_title--with-icon">
            <span className="login_title_icon" aria-hidden="true">
              <HiOutlineFingerPrint />
            </span>
            Login
          </p>
          <p className="login_title_subtitle">
            Sign in to continue to AI Study Hub
          </p>
        </div>

        {loginNotice && (
          <div className={`login_notice ${loginNotice.type}`} role="alert">
            <strong>{loginNotice.title}</strong>
            <span>{loginNotice.message}</span>
          </div>
        )}

        <div className="login_flex">
          <FormInput
            type="text"
            label="Username or gmail"
            className="username_input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />

          <FormInput
            type="password"
            label="Password"
            className="password_input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        <button className="login_submit" type="submit">
          Submit
        </button>

        {/* --- NÚT GUEST LOGIN --- */}
        <button
          className="guest_login_btn"
          type="button"
          onClick={handleGuestLogin}
          style={{
            marginTop: "10px",
            width: "100%",
            padding: "12px",
            backgroundColor: "var(--bg-secondary)",
            color: "var(--text-secondary)",
            border: "1px solid var(--input-border)",
            borderRadius: "6px",
            cursor: "pointer",
            fontWeight: "600",
            transition: "0.2s",
          }}
        >
          Log in as Guest
        </button>

        <p className="login_message">
          Didn't have an account?{" "}
          <span
            onClick={() => navigate("/register")}
            style={{
              color: "var(--accent-color)",
              cursor: "pointer",
              textDecoration: "underline",
              fontWeight: "500",
            }}
          >
            Create one
          </span>
        </p>

        <p className="forgot_password_message">
          <span
            onClick={() => navigate("/forgot-password")}
            style={{
              color: "var(--accent-color)",
              cursor: "pointer",
              textDecoration: "none",
            }}
          >
            Forgot password?
          </span>
        </p>

        <div className="account_link_container">
          <p className="link_account_text">Or with</p>

          <div
            style={{
              display: "flex",
              justifyContent: "center",
              marginTop: "10px",
            }}
          >
            <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
              <GoogleLogin
                onSuccess={handleGoogleSuccess}
                onError={handleGoogleError}
                useOneTap={false}
              />
            </GoogleOAuthProvider>
          </div>
        </div>
      </form>
    </div>
  );
}

export default LoginPage;
