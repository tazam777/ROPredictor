#!/bin/bash

BACKEND_PORT=8000
FRONTEND_PORT=3000

echo "======================================"
echo "🔧 ROPredictor Full Stack Startup"
echo "======================================"

# ---------------------------------------
# Kill backend port if in use
# ---------------------------------------
echo ""
echo "🔍 Checking backend port $BACKEND_PORT..."

BACKEND_PID=$(lsof -ti :$BACKEND_PORT)

if [ ! -z "$BACKEND_PID" ]; then
  echo "⚠️ Port $BACKEND_PORT in use by PID $BACKEND_PID"
  echo "🛑 Killing backend process..."
  kill -9 $BACKEND_PID
  sleep 1
  echo "✅ Backend port freed."
else
  echo "✅ Backend port is free."
fi

# ---------------------------------------
# Kill frontend port if in use
# ---------------------------------------
echo ""
echo "🔍 Checking frontend port $FRONTEND_PORT..."

FRONTEND_PID=$(lsof -ti :$FRONTEND_PORT)

if [ ! -z "$FRONTEND_PID" ]; then
  echo "⚠️ Port $FRONTEND_PORT in use by PID $FRONTEND_PID"
  echo "🛑 Killing frontend process..."
  kill -9 $FRONTEND_PID
  sleep 1
  echo "✅ Frontend port freed."
else
  echo "✅ Frontend port is free."
fi

# ---------------------------------------
# Start Backend
# ---------------------------------------
echo ""
echo "🚀 Starting FastAPI backend on port $BACKEND_PORT..."
uvicorn main:app --host 0.0.0.0 --port $BACKEND_PORT --reload &

BACKEND_STARTED_PID=$!

# ---------------------------------------
# Start Frontend
# ---------------------------------------
echo ""
echo "🚀 Starting Next.js frontend..."

cd ui || {
  echo "❌ Could not find ui/ folder"
  exit 1
}

npm run dev &

FRONTEND_STARTED_PID=$!

echo ""
echo "======================================"
echo "✅ Backend:  http://127.0.0.1:$BACKEND_PORT"
echo "✅ Frontend: http://localhost:$FRONTEND_PORT"
echo "======================================"
echo ""
echo "Press CTRL+C to stop everything."

# Wait so both processes stay attached
wait
