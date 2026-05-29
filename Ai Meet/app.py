import os
import jwt
import bcrypt
import random
import string
import smtplib
import threading
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from datetime import datetime, timedelta
from functools import wraps
from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
from flask_socketio import SocketIO, join_room, leave_room, emit
from pymongo import MongoClient
from bson import ObjectId
from dotenv import load_dotenv
from groq import Groq
import json
import re

load_dotenv()

app = Flask(__name__, static_folder='frontend', static_url_path='')
app.config['SECRET_KEY'] = os.getenv('FLASK_SECRET_KEY', 'fallback_secret')
CORS(app, origins="*")
socketio = SocketIO(app, cors_allowed_origins="*", async_mode='eventlet')

# MongoDB
client = MongoClient(os.getenv('MONGODB_URI', 'mongodb://localhost:27017/'))
db = client[os.getenv('DATABASE_NAME', 'ai_meet_platform')]

# Groq
groq_client = Groq(api_key=os.getenv('GROQ_API_KEY'))

JWT_SECRET = os.getenv('JWT_SECRET_KEY', 'fallback_jwt_secret')

# Collections
users_col = db['users']
meetings_col = db['meetings']
messages_col = db['messages']
notes_col = db['notes']
transcripts_col = db['transcripts']

# Active rooms tracking
active_rooms = {}

# Email config
SMTP_HOST   = os.getenv('SMTP_HOST', 'smtp.gmail.com')
SMTP_PORT   = int(os.getenv('SMTP_PORT', 587))
SMTP_USER   = os.getenv('SMTP_USER', '')
SMTP_PASS   = os.getenv('SMTP_PASS', '')
SMTP_FROM   = os.getenv('SMTP_FROM', SMTP_USER)

# ─── Email Helper ─────────────────────────────────────────────────────────────

def send_meeting_invite_email(to_email, to_name, meeting):
    """Send a styled HTML meeting invite email (runs in background thread)."""
    if not SMTP_USER or not SMTP_PASS:
        print(f"[EMAIL] SMTP not configured – skipping email to {to_email}")
        return

    try:
        dt = datetime.fromisoformat(meeting['scheduled_at'])
        date_str = dt.strftime('%A, %B %d, %Y')
        time_str = dt.strftime('%I:%M %p UTC')
    except Exception:
        date_str = meeting['scheduled_at']
        time_str = ''

    subject = f"📅 Meeting Invitation: {meeting['title']}"
    html = f"""
    <!DOCTYPE html>
    <html>
    <body style="font-family:Inter,Arial,sans-serif;background:#0f0f1a;margin:0;padding:0">
      <div style="max-width:560px;margin:30px auto;background:#1a1a2e;border-radius:16px;overflow:hidden;border:1px solid rgba(108,99,255,0.3)">
        <div style="background:linear-gradient(135deg,#6c63ff,#a855f7);padding:32px 28px;text-align:center">
          <div style="font-size:2rem">⚡</div>
          <h1 style="color:#fff;margin:8px 0 4px;font-size:1.5rem">AiMeet</h1>
          <p style="color:rgba(255,255,255,0.8);margin:0;font-size:0.9rem">You have been invited to a meeting</p>
        </div>
        <div style="padding:32px 28px">
          <h2 style="color:#fff;font-size:1.25rem;margin:0 0 20px">{meeting['title']}</h2>
          <table style="width:100%;border-collapse:collapse">
            <tr>
              <td style="padding:10px 0;color:#a0a0b8;font-size:0.85rem;width:120px">📅 Date</td>
              <td style="padding:10px 0;color:#e0e0ff;font-size:0.9rem;font-weight:600">{date_str}</td>
            </tr>
            <tr>
              <td style="padding:10px 0;color:#a0a0b8;font-size:0.85rem">🕐 Time</td>
              <td style="padding:10px 0;color:#e0e0ff;font-size:0.9rem;font-weight:600">{time_str}</td>
            </tr>
            <tr>
              <td style="padding:10px 0;color:#a0a0b8;font-size:0.85rem">⏱ Duration</td>
              <td style="padding:10px 0;color:#e0e0ff;font-size:0.9rem;font-weight:600">{meeting.get('duration', 60)} minutes</td>
            </tr>
            <tr>
              <td style="padding:10px 0;color:#a0a0b8;font-size:0.85rem">👤 Host</td>
              <td style="padding:10px 0;color:#e0e0ff;font-size:0.9rem;font-weight:600">{meeting.get('host_name', 'Admin')}</td>
            </tr>
            <tr>
              <td style="padding:10px 0;color:#a0a0b8;font-size:0.85rem">🆔 Meeting ID</td>
              <td style="padding:10px 0;color:#a855f7;font-size:0.9rem;font-weight:700;font-family:monospace">{meeting['meeting_id']}</td>
            </tr>
            {f'<tr><td style="padding:10px 0;color:#a0a0b8;font-size:0.85rem">📝 Description</td><td style="padding:10px 0;color:#e0e0ff;font-size:0.85rem">{meeting["description"]}</td></tr>' if meeting.get('description') else ''}
          </table>
          <div style="margin:28px 0;text-align:center">
            <a href="http://localhost:5000" style="display:inline-block;padding:14px 32px;background:linear-gradient(135deg,#6c63ff,#a855f7);color:#fff;text-decoration:none;border-radius:10px;font-weight:700;font-size:1rem">▶ Join Meeting</a>
          </div>
          <p style="color:#6b7280;font-size:0.78rem;text-align:center;margin:0">Hi {to_name}, you have been invited. Login at <a href="http://localhost:5000" style="color:#a855f7">AiMeet</a> and join with Meeting ID: <strong style="color:#a855f7">{meeting['meeting_id']}</strong></p>
        </div>
      </div>
    </body>
    </html>"""

    msg = MIMEMultipart('alternative')
    msg['Subject'] = subject
    msg['From']    = SMTP_FROM
    msg['To']      = to_email
    msg.attach(MIMEText(html, 'html'))

    try:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT) as server:
            server.ehlo()
            server.starttls()
            server.login(SMTP_USER, SMTP_PASS)
            server.sendmail(SMTP_FROM, to_email, msg.as_string())
        print(f"[EMAIL] Invite sent to {to_email}")
    except Exception as e:
        print(f"[EMAIL] Failed to send to {to_email}: {e}")


def notify_all_users_about_meeting(meeting):
    """Send meeting invite emails to all active non-admin users in a background thread."""
    def _send():
        users = users_col.find({'is_active': True, 'role': {'$ne': 'admin'}}, {'email': 1, 'name': 1})
        for user in users:
            send_meeting_invite_email(user['email'], user['name'], meeting)
    thread = threading.Thread(target=_send, daemon=True)
    thread.start()


def send_welcome_email(to_email, to_name):
    """Send a styled HTML welcome email after user registration."""
    if not SMTP_USER or not SMTP_PASS:
        print(f"[EMAIL] SMTP not configured – skipping welcome email to {to_email}")
        return

    subject = "❤️ Welcome to AiMeet – Your Account is Ready!"
    html = f"""
    <!DOCTYPE html>
    <html>
    <body style="font-family:Inter,Arial,sans-serif;background:#0f0f1a;margin:0;padding:0">
      <div style="max-width:560px;margin:30px auto;background:#1a1a2e;border-radius:16px;overflow:hidden;border:1px solid rgba(108,99,255,0.3)">

        <!-- Header -->
        <div style="background:linear-gradient(135deg,#6c63ff,#a855f7);padding:40px 28px;text-align:center">
          <div style="font-size:2.5rem;margin-bottom:8px">⚡</div>
          <h1 style="color:#fff;margin:0 0 6px;font-size:1.8rem;font-weight:800">AiMeet</h1>
          <p style="color:rgba(255,255,255,0.85);margin:0;font-size:1rem">AI-Powered Meeting Platform</p>
        </div>

        <!-- Body -->
        <div style="padding:36px 28px">
          <h2 style="color:#fff;font-size:1.3rem;margin:0 0 12px">Welcome aboard, {to_name}! 🎉</h2>
          <p style="color:#a0a0c8;font-size:0.9rem;line-height:1.7;margin:0 0 24px">
            Your account has been successfully created. You are now part of <strong style="color:#a855f7">AiMeet</strong> —
            the intelligent meeting platform powered by AI.
          </p>

          <!-- Feature list -->
          <div style="background:#13132b;border-radius:12px;padding:20px;margin-bottom:24px;border:1px solid rgba(108,99,255,0.2)">
            <p style="color:#a855f7;font-size:0.78rem;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;margin:0 0 14px">What you can do</p>
            <table style="width:100%;border-collapse:collapse">
              <tr>
                <td style="padding:8px 0;color:#e0e0ff;font-size:0.88rem">📅</td>
                <td style="padding:8px 0 8px 10px;color:#c0c0e0;font-size:0.88rem">View and join meetings scheduled by your admin</td>
              </tr>
              <tr>
                <td style="padding:8px 0;color:#e0e0ff;font-size:0.88rem">🤖</td>
                <td style="padding:8px 0 8px 10px;color:#c0c0e0;font-size:0.88rem">Chat with the AI assistant for meeting insights</td>
              </tr>
              <tr>
                <td style="padding:8px 0;color:#e0e0ff;font-size:0.88rem">📝</td>
                <td style="padding:8px 0 8px 10px;color:#c0c0e0;font-size:0.88rem">Take smart notes and get AI-powered summaries</td>
              </tr>
              <tr>
                <td style="padding:8px 0;color:#e0e0ff;font-size:0.88rem">🎤</td>
                <td style="padding:8px 0 8px 10px;color:#c0c0e0;font-size:0.88rem">Collaborate in real-time with audio and video</td>
              </tr>
            </table>
          </div>

          <!-- Account info -->
          <div style="background:#13132b;border-radius:12px;padding:20px;margin-bottom:28px;border:1px solid rgba(108,99,255,0.2)">
            <p style="color:#a855f7;font-size:0.78rem;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;margin:0 0 14px">Your Account</p>
            <table style="width:100%;border-collapse:collapse">
              <tr>
                <td style="padding:8px 0;color:#a0a0b8;font-size:0.85rem;width:100px">👤 Name</td>
                <td style="padding:8px 0;color:#e0e0ff;font-size:0.88rem;font-weight:600">{to_name}</td>
              </tr>
              <tr>
                <td style="padding:8px 0;color:#a0a0b8;font-size:0.85rem">✉ Email</td>
                <td style="padding:8px 0;color:#e0e0ff;font-size:0.88rem;font-weight:600">{to_email}</td>
              </tr>
              <tr>
                <td style="padding:8px 0;color:#a0a0b8;font-size:0.85rem">🔑 Role</td>
                <td style="padding:8px 0;color:#10b981;font-size:0.88rem;font-weight:600">Member</td>
              </tr>
            </table>
          </div>

          <!-- CTA Button -->
          <div style="text-align:center;margin-bottom:24px">
            <a href="http://localhost:5000" style="display:inline-block;padding:14px 40px;background:linear-gradient(135deg,#6c63ff,#a855f7);color:#fff;text-decoration:none;border-radius:10px;font-weight:700;font-size:1rem;letter-spacing:0.02em">
              ▶ Go to AiMeet
            </a>
          </div>

          <p style="color:#5a5a7a;font-size:0.78rem;text-align:center;margin:0">
            You will receive email notifications when meetings are scheduled for you.
          </p>
        </div>

        <!-- Footer -->
        <div style="padding:16px 28px;border-top:1px solid rgba(108,99,255,0.15);text-align:center">
          <p style="color:#4a4a6a;font-size:0.75rem;margin:0">&copy; 2026 AiMeet • AI-Powered Meetings</p>
        </div>
      </div>
    </body>
    </html>"""

    msg = MIMEMultipart('alternative')
    msg['Subject'] = subject
    msg['From']    = SMTP_FROM
    msg['To']      = to_email
    msg.attach(MIMEText(html, 'html'))

    def _send():
        try:
            with smtplib.SMTP(SMTP_HOST, SMTP_PORT) as server:
                server.ehlo()
                server.starttls()
                server.login(SMTP_USER, SMTP_PASS)
                server.sendmail(SMTP_FROM, to_email, msg.as_string())
            print(f"[EMAIL] Welcome email sent to {to_email}")
        except Exception as e:
            print(f"[EMAIL] Failed to send welcome email to {to_email}: {e}")

    thread = threading.Thread(target=_send, daemon=True)
    thread.start()

# ─── Helpers ────────────────────────────────────────────────────────────────

def generate_meeting_id():
    return ''.join(random.choices(string.ascii_lowercase + string.digits, k=10))

def token_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        token = request.headers.get('Authorization', '').replace('Bearer ', '')
        if not token:
            return jsonify({'error': 'Token missing'}), 401
        try:
            data = jwt.decode(token, JWT_SECRET, algorithms=['HS256'])
            current_user = users_col.find_one({'_id': ObjectId(data['user_id'])})
            if not current_user:
                return jsonify({'error': 'Invalid token'}), 401
        except Exception as e:
            return jsonify({'error': 'Invalid token', 'details': str(e)}), 401
        return f(current_user, *args, **kwargs)
    return decorated

def is_admin(user):
    """Check if a user has admin privileges via either admin:True flag or role:'admin'"""
    return bool(user.get('admin')) or user.get('role') == 'admin'

def admin_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        token = request.headers.get('Authorization', '').replace('Bearer ', '')
        if not token:
            return jsonify({'error': 'Token missing'}), 401
        try:
            data = jwt.decode(token, JWT_SECRET, algorithms=['HS256'])
            current_user = users_col.find_one({'_id': ObjectId(data['user_id'])})
            if not current_user or not is_admin(current_user):
                return jsonify({'error': 'Admin access required'}), 403
        except:
            return jsonify({'error': 'Invalid token'}), 401
        return f(current_user, *args, **kwargs)
    return decorated

def serialize_doc(doc):
    if doc is None:
        return None
    doc['_id'] = str(doc['_id'])
    return doc

def call_groq(system_prompt, user_message, model="llama-3.3-70b-versatile"):
    try:
        response = groq_client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_message}
            ],
            max_tokens=2048,
            temperature=0.7
        )
        return response.choices[0].message.content
    except Exception as e:
        return f"AI service error: {str(e)}"

# ─── Email Test Route ─────────────────────────────────────────────────────────

@app.route('/api/test-email')
def test_email():
    """Quick test – sends a welcome email to SMTP_USER to verify config."""
    if not SMTP_USER or not SMTP_PASS:
        return jsonify({'error': 'SMTP not configured in .env'}), 400
    try:
        send_welcome_email(SMTP_USER, 'Test User')
        return jsonify({'success': True, 'message': f'Test email sent to {SMTP_USER}'})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

# ─── Auth Routes ─────────────────────────────────────────────────────────────

@app.route('/api/auth/register', methods=['POST'])
def register():
    data = request.json
    if not data:
        return jsonify({'error': 'No data provided'}), 400

    required = ['name', 'email', 'password']
    for field in required:
        if not data.get(field):
            return jsonify({'error': f'{field} is required'}), 400

    if users_col.find_one({'email': data['email']}):
        return jsonify({'error': 'Email already registered'}), 409

    hashed = bcrypt.hashpw(data['password'].encode(), bcrypt.gensalt())
    user = {
        'name': data['name'],
        'email': data['email'],
        'password': hashed,
        'role': 'user',
        'avatar': data.get('avatar', ''),
        'department': data.get('department', ''),
        'created_at': datetime.utcnow().isoformat(),
        'last_login': None,
        'meetings_attended': 0,
        'meetings_hosted': 0,
        'is_active': True
    }
    result = users_col.insert_one(user)
    token = jwt.encode({'user_id': str(result.inserted_id), 'exp': datetime.utcnow() + timedelta(days=7)}, JWT_SECRET, algorithm='HS256')

    # Send welcome email in background (non-blocking)
    send_welcome_email(data['email'], data['name'])

    user_data = {k: v for k, v in user.items() if k != 'password'}
    user_data['_id'] = str(result.inserted_id)
    return jsonify({'token': token, 'user': user_data}), 201

@app.route('/api/auth/login', methods=['POST'])
def login():
    data = request.json
    if not data:
        return jsonify({'error': 'No data provided'}), 400

    user = users_col.find_one({'email': data.get('email')})
    if not user or not bcrypt.checkpw(data.get('password', '').encode(), user['password']):
        return jsonify({'error': 'Invalid credentials'}), 401

    if not user.get('is_active', True):
        return jsonify({'error': 'Account disabled'}), 403

    # Determine admin status: check admin:true boolean field OR role:'admin'
    user_is_admin = is_admin(user)

    # If user has admin flag but role isn't synced, sync it
    if user_is_admin and user.get('role') != 'admin':
        users_col.update_one({'_id': user['_id']}, {'$set': {'role': 'admin'}})
        user['role'] = 'admin'

    users_col.update_one({'_id': user['_id']}, {'$set': {'last_login': datetime.utcnow().isoformat()}})
    token = jwt.encode({'user_id': str(user['_id']), 'exp': datetime.utcnow() + timedelta(days=7)}, JWT_SECRET, algorithm='HS256')

    user_data = {k: v for k, v in user.items() if k != 'password'}
    user_data['_id'] = str(user['_id'])
    # Always expose admin flag as boolean in response
    user_data['admin'] = user_is_admin
    return jsonify({'token': token, 'user': user_data, 'is_admin': user_is_admin})

@app.route('/api/auth/me', methods=['GET'])
@token_required
def get_me(current_user):
    user_data = {k: v for k, v in current_user.items() if k != 'password'}
    user_data['_id'] = str(user_data['_id'])
    return jsonify({'user': user_data})

# ─── Meeting Routes ───────────────────────────────────────────────────────────

@app.route('/api/meetings', methods=['GET'])
@token_required
def get_meetings(current_user):
    uid = str(current_user['_id'])
    # All users (admin and regular) see ALL meetings so users can join admin-created meetings
    cursor = meetings_col.find({}).sort('scheduled_at', -1)
    meetings = [serialize_doc(m) for m in cursor]
    return jsonify({'meetings': meetings})

@app.route('/api/meetings', methods=['POST'])
@token_required
def create_meeting(current_user):
    # Only admins can schedule meetings
    if not is_admin(current_user):
        return jsonify({'error': 'Only admins can schedule meetings'}), 403

    data = request.json
    if not data:
        return jsonify({'error': 'No data'}), 400

    meeting_id = generate_meeting_id()
    meeting = {
        'meeting_id': meeting_id,
        'title': data.get('title', 'Untitled Meeting'),
        'description': data.get('description', ''),
        'host_id': str(current_user['_id']),
        'host_name': current_user['name'],
        'participants': data.get('participants', []),
        'scheduled_at': data.get('scheduled_at', datetime.utcnow().isoformat()),
        'duration': data.get('duration', 60),
        'status': 'scheduled',
        'type': data.get('type', 'video'),
        'agenda': data.get('agenda', ''),
        'tags': data.get('tags', []),
        'recording_url': '',
        'summary': '',
        'action_items': [],
        'created_at': datetime.utcnow().isoformat(),
        'ended_at': None,
        'is_recurring': data.get('is_recurring', False),
        'recurrence': data.get('recurrence', None)
    }
    result = meetings_col.insert_one(meeting)
    users_col.update_one({'_id': current_user['_id']}, {'$inc': {'meetings_hosted': 1}})
    meeting['_id'] = str(result.inserted_id)

    # Send email invites to all active users in the background
    notify_all_users_about_meeting(meeting)

    return jsonify({'meeting': meeting}), 201

@app.route('/api/meetings/<meeting_id>', methods=['GET'])
@token_required
def get_meeting(current_user, meeting_id):
    meeting = meetings_col.find_one({'meeting_id': meeting_id})
    if not meeting:
        meeting = meetings_col.find_one({'_id': ObjectId(meeting_id)}) if len(meeting_id) == 24 else None
    if not meeting:
        return jsonify({'error': 'Meeting not found'}), 404
    return jsonify({'meeting': serialize_doc(meeting)})

@app.route('/api/meetings/<meeting_id>', methods=['PUT'])
@token_required
def update_meeting(current_user, meeting_id):
    data = request.json
    meeting = meetings_col.find_one({'meeting_id': meeting_id})
    if not meeting:
        return jsonify({'error': 'Meeting not found'}), 404
    if str(current_user['_id']) != meeting['host_id'] and current_user.get('role') != 'admin':
        return jsonify({'error': 'Permission denied'}), 403

    allowed = ['title', 'description', 'scheduled_at', 'duration', 'agenda', 'tags', 'status']
    update_data = {k: v for k, v in data.items() if k in allowed}
    meetings_col.update_one({'meeting_id': meeting_id}, {'$set': update_data})
    updated = meetings_col.find_one({'meeting_id': meeting_id})
    return jsonify({'meeting': serialize_doc(updated)})

@app.route('/api/meetings/<meeting_id>/join', methods=['POST'])
@token_required
def join_meeting_api(current_user, meeting_id):
    meeting = meetings_col.find_one({'meeting_id': meeting_id})
    if not meeting:
        return jsonify({'error': 'Meeting not found'}), 404

    uid = str(current_user['_id'])
    if uid not in meeting.get('participants', []):
        meetings_col.update_one({'meeting_id': meeting_id}, {'$addToSet': {'participants': uid}})
        users_col.update_one({'_id': current_user['_id']}, {'$inc': {'meetings_attended': 1}})
    
    if meeting['status'] == 'scheduled':
        meetings_col.update_one({'meeting_id': meeting_id}, {'$set': {'status': 'active'}})

    return jsonify({'success': True, 'meeting_id': meeting_id})

@app.route('/api/meetings/<meeting_id>/end', methods=['POST'])
@token_required
def end_meeting(current_user, meeting_id):
    meeting = meetings_col.find_one({'meeting_id': meeting_id})
    if not meeting:
        return jsonify({'error': 'Meeting not found'}), 404
    if str(current_user['_id']) != meeting['host_id'] and current_user.get('role') != 'admin':
        return jsonify({'error': 'Only host can end meeting'}), 403

    meetings_col.update_one({'meeting_id': meeting_id}, {
        '$set': {'status': 'ended', 'ended_at': datetime.utcnow().isoformat()}
    })
    socketio.emit('meeting_ended', {'meeting_id': meeting_id}, room=meeting_id)
    return jsonify({'success': True})

@app.route('/api/meetings/<meeting_id>/delete', methods=['DELETE'])
@token_required
def delete_meeting(current_user, meeting_id):
    meeting = meetings_col.find_one({'meeting_id': meeting_id})
    if not meeting:
        return jsonify({'error': 'Meeting not found'}), 404
    if str(current_user['_id']) != meeting['host_id'] and current_user.get('role') != 'admin':
        return jsonify({'error': 'Permission denied'}), 403
    meetings_col.delete_one({'meeting_id': meeting_id})
    return jsonify({'success': True})

# ─── Messages Routes ──────────────────────────────────────────────────────────

@app.route('/api/meetings/<meeting_id>/messages', methods=['GET'])
@token_required
def get_messages(current_user, meeting_id):
    msgs = list(messages_col.find({'meeting_id': meeting_id}).sort('timestamp', 1))
    return jsonify({'messages': [serialize_doc(m) for m in msgs]})

# ─── Notes Routes ─────────────────────────────────────────────────────────────

@app.route('/api/meetings/<meeting_id>/notes', methods=['GET'])
@token_required
def get_notes(current_user, meeting_id):
    note = notes_col.find_one({'meeting_id': meeting_id})
    return jsonify({'notes': serialize_doc(note) if note else None})

@app.route('/api/meetings/<meeting_id>/notes', methods=['POST'])
@token_required
def save_notes(current_user, meeting_id):
    data = request.json
    content = data.get('content', '')
    now = datetime.utcnow().isoformat()
    notes_col.update_one(
        {'meeting_id': meeting_id},
        {'$set': {'content': content, 'updated_at': now, 'updated_by': str(current_user['_id'])}},
        upsert=True
    )
    return jsonify({'success': True})

# ─── AI Routes ────────────────────────────────────────────────────────────────

@app.route('/api/ai/summarize', methods=['POST'])
@token_required
def ai_summarize(current_user):
    data = request.json
    transcript = data.get('transcript', '')
    notes = data.get('notes', '')
    meeting_id = data.get('meeting_id', '')

    content = f"Transcript:\n{transcript}\n\nNotes:\n{notes}" if transcript or notes else "No content provided."

    summary = call_groq(
        "You are an expert meeting summarizer. Create a concise, professional meeting summary with key decisions, topics discussed, and outcomes. Format with clear sections.",
        f"Please summarize this meeting:\n\n{content}"
    )

    if meeting_id:
        meetings_col.update_one({'meeting_id': meeting_id}, {'$set': {'summary': summary}})

    return jsonify({'summary': summary})

@app.route('/api/ai/action-items', methods=['POST'])
@token_required
def ai_action_items(current_user):
    data = request.json
    content = data.get('content', '')
    meeting_id = data.get('meeting_id', '')

    result = call_groq(
        "You are an expert at extracting action items from meetings. Extract all action items, assignees, and deadlines. Return a JSON array of objects with fields: task, assignee, deadline, priority (high/medium/low).",
        f"Extract action items from this meeting content:\n\n{content}"
    )

    try:
        json_match = re.search(r'\[.*\]', result, re.DOTALL)
        action_items = json.loads(json_match.group()) if json_match else []
    except:
        action_items = [{'task': result, 'assignee': 'Team', 'deadline': 'TBD', 'priority': 'medium'}]

    if meeting_id:
        meetings_col.update_one({'meeting_id': meeting_id}, {'$set': {'action_items': action_items}})

    return jsonify({'action_items': action_items})

@app.route('/api/ai/smart-notes', methods=['POST'])
@token_required
def ai_smart_notes(current_user):
    data = request.json
    content = data.get('content', '')

    notes = call_groq(
        "You are an expert note-taker. Create well-structured, concise smart notes from the provided content. Use bullet points, headers, and highlight key insights.",
        f"Create smart notes from:\n\n{content}"
    )
    return jsonify({'notes': notes})

@app.route('/api/ai/transcribe', methods=['POST'])
@token_required
def ai_transcribe(current_user):
    data = request.json
    raw_text = data.get('text', '')
    meeting_id = data.get('meeting_id', '')

    cleaned = call_groq(
        "You are a professional transcriptionist. Clean, format and structure the provided raw speech text into a readable transcript with speaker identification where possible.",
        f"Format this transcript:\n\n{raw_text}"
    )

    if meeting_id:
        transcripts_col.update_one(
            {'meeting_id': meeting_id},
            {'$push': {'entries': {'text': cleaned, 'timestamp': datetime.utcnow().isoformat(), 'user': str(current_user['_id'])}}},
            upsert=True
        )
    return jsonify({'transcript': cleaned})

@app.route('/api/ai/chat', methods=['POST'])
@token_required
def ai_chat(current_user):
    data = request.json
    message = data.get('message', '')
    meeting_context = data.get('context', '')
    history = data.get('history', [])

    system_prompt = f"""You are an intelligent AI meeting assistant for the AiMeet platform. 
You help users with meeting-related questions, provide insights, and assist with productivity.
Current meeting context: {meeting_context if meeting_context else 'General assistance mode'}
Be helpful, concise, and professional."""

    messages = [{"role": "system", "content": system_prompt}]
    for h in history[-10:]:
        messages.append({"role": h['role'], "content": h['content']})
    messages.append({"role": "user", "content": message})

    try:
        response = groq_client.chat.completions.create(
            model="llama-3.3-70b-versatile",
            messages=messages,
            max_tokens=1024,
            temperature=0.7
        )
        reply = re.sub(r'\*+', '', response.choices[0].message.content)
    except Exception as e:
        reply = f"AI service error: {str(e)}"

    return jsonify({'reply': reply})

@app.route('/api/ai/agenda', methods=['POST'])
@token_required
def ai_generate_agenda(current_user):
    data = request.json
    title = data.get('title', '')
    description = data.get('description', '')
    duration = data.get('duration', 60)

    agenda = call_groq(
        "You are an expert meeting facilitator. Generate a detailed, time-boxed meeting agenda that maximizes productivity.",
        f"Generate an agenda for a {duration}-minute meeting titled '{title}'. Description: {description}"
    )
    return jsonify({'agenda': agenda})

# ─── Admin Routes ─────────────────────────────────────────────────────────────

@app.route('/api/admin/users', methods=['GET'])
@admin_required
def admin_get_users(current_user):
    users = list(users_col.find({}, {'password': 0}))
    return jsonify({'users': [serialize_doc(u) for u in users]})

@app.route('/api/admin/users/<user_id>', methods=['PUT'])
@admin_required
def admin_update_user(current_user, user_id):
    data = request.json
    allowed = ['name', 'role', 'is_active', 'department', 'admin']
    update_data = {k: v for k, v in data.items() if k in allowed}
    # Keep admin flag and role in sync
    if 'admin' in update_data:
        update_data['role'] = 'admin' if update_data['admin'] else 'user'
    if 'role' in update_data and 'admin' not in update_data:
        update_data['admin'] = (update_data['role'] == 'admin')
    users_col.update_one({'_id': ObjectId(user_id)}, {'$set': update_data})
    return jsonify({'success': True})

@app.route('/api/admin/users/<user_id>', methods=['DELETE'])
@admin_required
def admin_delete_user(current_user, user_id):
    users_col.delete_one({'_id': ObjectId(user_id)})
    return jsonify({'success': True})

@app.route('/api/admin/stats', methods=['GET'])
@admin_required
def admin_stats(current_user):
    total_users = users_col.count_documents({})
    total_meetings = meetings_col.count_documents({})
    active_meetings = meetings_col.count_documents({'status': 'active'})
    ended_meetings = meetings_col.count_documents({'status': 'ended'})
    return jsonify({
        'total_users': total_users,
        'total_meetings': total_meetings,
        'active_meetings': active_meetings,
        'ended_meetings': ended_meetings,
        'scheduled_meetings': meetings_col.count_documents({'status': 'scheduled'})
    })

@app.route('/api/admin/meetings', methods=['GET'])
@admin_required
def admin_get_all_meetings(current_user):
    meetings = list(meetings_col.find({}).sort('created_at', -1))
    return jsonify({'meetings': [serialize_doc(m) for m in meetings]})

# ─── User Routes ──────────────────────────────────────────────────────────────

@app.route('/api/users', methods=['GET'])
@token_required
def get_users(current_user):
    users = list(users_col.find({'is_active': True}, {'password': 0, 'name': 1, 'email': 1, 'department': 1}))
    return jsonify({'users': [serialize_doc(u) for u in users]})

@app.route('/api/users/profile', methods=['PUT'])
@token_required
def update_profile(current_user):
    data = request.json
    allowed = ['name', 'department', 'avatar']
    update_data = {k: v for k, v in data.items() if k in allowed}
    users_col.update_one({'_id': current_user['_id']}, {'$set': update_data})
    return jsonify({'success': True})

# ─── Static Routes ────────────────────────────────────────────────────────────

@app.route('/')
def serve_index():
    return send_from_directory('frontend', 'index.html')

@app.route('/<path:path>')
def serve_static(path):
    try:
        return send_from_directory('frontend', path)
    except:
        return send_from_directory('frontend', 'index.html')

# ─── Socket.IO Events ─────────────────────────────────────────────────────────

@socketio.on('join_room')
def on_join(data):
    room = data.get('room')
    user_id = data.get('user_id')
    user_name = data.get('user_name')
    join_room(room)
    if room not in active_rooms:
        active_rooms[room] = {}
    active_rooms[room][user_id] = {'name': user_name, 'id': user_id}
    emit('user_joined', {'user_id': user_id, 'user_name': user_name, 'participants': list(active_rooms[room].values())}, room=room)

@socketio.on('leave_room')
def on_leave(data):
    room = data.get('room')
    user_id = data.get('user_id')
    leave_room(room)
    if room in active_rooms and user_id in active_rooms[room]:
        del active_rooms[room][user_id]
    emit('user_left', {'user_id': user_id, 'participants': list(active_rooms.get(room, {}).values())}, room=room)

@socketio.on('send_message')
def on_message(data):
    room = data.get('room')
    msg = {
        'meeting_id': room,
        'user_id': data.get('user_id'),
        'user_name': data.get('user_name'),
        'content': data.get('content'),
        'type': data.get('type', 'text'),
        'timestamp': datetime.utcnow().isoformat()
    }
    messages_col.insert_one(msg.copy())
    msg.pop('_id', None)
    emit('new_message', msg, room=room)

@socketio.on('webrtc_offer')
def on_webrtc_offer(data):
    emit('webrtc_offer', data, room=data.get('room'), skip_sid=request.sid)

@socketio.on('webrtc_answer')
def on_webrtc_answer(data):
    emit('webrtc_answer', data, room=data.get('room'), skip_sid=request.sid)

@socketio.on('webrtc_ice')
def on_ice_candidate(data):
    emit('webrtc_ice', data, room=data.get('room'), skip_sid=request.sid)

@socketio.on('user_media_toggle')
def on_media_toggle(data):
    emit('peer_media_toggle', data, room=data.get('room'), skip_sid=request.sid)

@socketio.on('transcript_update')
def on_transcript(data):
    emit('transcript_update', data, room=data.get('room'), skip_sid=request.sid)

@socketio.on('raise_hand')
def on_raise_hand(data):
    emit('hand_raised', data, room=data.get('room'))

# ─── Init Admin ───────────────────────────────────────────────────────────────

def init_admin():
    existing = users_col.find_one({'$or': [{'role': 'admin'}, {'admin': True}]})
    if not existing:
        hashed = bcrypt.hashpw('Admin@123'.encode(), bcrypt.gensalt())
        users_col.insert_one({
            'name': 'Super Admin',
            'email': 'admin@aimeet.com',
            'password': hashed,
            'role': 'admin',
            'admin': True,          # explicit admin boolean flag
            'avatar': '',
            'department': 'Administration',
            'created_at': datetime.utcnow().isoformat(),
            'last_login': None,
            'meetings_attended': 0,
            'meetings_hosted': 0,
            'is_active': True
        })
        print("[OK] Admin created: admin@aimeet.com / Admin@123")
    else:
        # Ensure existing admin has the admin:True boolean flag
        users_col.update_many({'role': 'admin'}, {'$set': {'admin': True}})
        print("[OK] Admin flag synced for existing admin accounts")

if __name__ == '__main__':
    init_admin()
    port = int(os.getenv('PORT', 5000))
    print(f"[START] AiMeet Platform running on http://localhost:{port}")
    socketio.run(app, host='0.0.0.0', port=port, debug=True)
