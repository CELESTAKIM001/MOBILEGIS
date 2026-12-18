from flask import Flask, render_template, send_from_directory, make_response

app = Flask(__name__)
app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 3600  # cache static data for 1h

CAMPUS = {"name": "DeKUT Navigator", "short": "DeKUT"}
CREATORS = ["Joram", "Mike", "Jumaa", "Jackson", "Alfred", "Senjura"]


@app.route("/")
def index():
    return render_template("index.html", campus=CAMPUS, creators=CREATORS)


@app.route("/sw.js")
def service_worker():
    # must be served from the site root so it can control the whole app
    r = make_response(send_from_directory(app.static_folder, "sw.js", mimetype="application/javascript"))
    r.headers["Cache-Control"] = "no-cache"
    r.headers["Service-Worker-Allowed"] = "/"
    return r


@app.route("/manifest.webmanifest")
def manifest():
    return send_from_directory(app.static_folder, "manifest.webmanifest", mimetype="application/manifest+json")


@app.route("/favicon.ico")
def favicon():
    return send_from_directory(app.static_folder + "/icons", "favicon.ico")


if __name__ == "__main__":
    app.run(debug=True)
