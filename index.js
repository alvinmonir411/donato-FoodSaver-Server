const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const { ObjectId } = require("mongodb");
const admin = require("firebase-admin");
const { MongoClient, ServerApiVersion } = require("mongodb");
dotenv.config();

// Initialize app
const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());
// Verify the token using Firebase Admin SDK\
const decoded = Buffer.from(
  process.env.VITE_FIREBASE_Service_KEY,
  "base64"
).toString("utf8");
const serviceAccount = JSON.parse(decoded);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});
const verifyFirebaseToken = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Unauthorized: No token provided" });
  }

  const token = authHeader.split(" ")[1];

  try {
    const decodedToken = await admin.auth().verifyIdToken(token);
    req.user = decodedToken;

    next();
  } catch (error) {
    console.error("Token verification failed:", error);
    return res.status(401).json({ message: "Unauthorized: Invalid token" });
  }
};

// Test route
app.get("/", (req, res) => {
  res.send("AssignMent 12 Server is running!");
});

const uri = process.env.VITE_URI;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
    serverSelectionTimeoutMS: 10000,
  },
});

async function run() {
  try {
    await client.connect();
    const userCollection = client.db("ZapshipDb").collection("User");
    // get user role
    app.get("/users/role/:email", verifyFirebaseToken, async (req, res) => {
      const email = req.params.email;
      try {
        const user = await userCollection.findOne({ email });
        if (!user) return res.status(404).json({ message: "User not found" });
        res.json({ role: user.role });
      } catch (err) {
        console.error("Role fetch error:", err);
        res.status(500).json({ message: "Internal server error" });
      }
    });

    // For Admin Check
    const verifyAdmin = async (req, res, next) => {
      try {
        const userEmail = req.user.email;
        const user = await userCollection.findOne({ email: userEmail });

        if (user?.role !== "admin") {
          return res
            .status(403)
            .json({ message: "Access denied: Admins only" });
        }
        next();
      } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Server error" });
      }
    };

    app.post("/user", async (req, res) => {
      const newUser = req.body;

      try {
        const existing = await userCollection.findOne({ email: newUser.email });
        if (existing)
          return res.status(409).send({ message: "User already exists" });

        const result = await userCollection.insertOne(newUser);
        return res.status(201).send(result);
      } catch (err) {
        console.error(err);
        res.status(500).send({ message: "Server error" });
      }
    });
    // thss is for Only Admin ROute
    app.get("/allUsers", verifyFirebaseToken, verifyAdmin, async (req, res) => {
      const result = await userCollection.find().toArray();
      res.send(result);
    });
    // 🚀 Promote to Admin
    app.patch(
      "/users/makeAdmin/:id",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const id = req.params.id;

        try {
          // Find the user to promote
          const userToPromote = await userCollection.findOne({
            _id: new ObjectId(id),
          });

          if (!userToPromote) {
            return res.status(404).json({ message: "User not found" });
          }

          if (userToPromote.email === "alvinmonir411@gmail.com") {
            return res
              .status(403)
              .json({ message: "Cannot change main admin role" });
          }

          // Update role to admin
          const result = await userCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { role: "admin" } }
          );

          res.json({ message: "User promoted to admin" });
        } catch (error) {
          console.error("Error promoting user:", error);
          res.status(500).json({ message: "Server error" });
        }
      }
    );

    // ❌ Delete a User
    app.delete(
      "/users/:id",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const targetUserId = req.params.id;
        const requesterEmail = req.user.email;

        try {
          const targetUser = await userCollection.findOne({
            _id: new ObjectId(targetUserId),
          });

          if (!targetUser) {
            return res.status(404).json({ message: "User not found" });
          }

          // Prevent others from deleting the main admin
          if (
            targetUser.email === "alvinmonir411@gmail.com" &&
            requesterEmail !== "alvinmonir411@gmail.com"
          ) {
            return res
              .status(403)
              .json({ message: "You cannot delete the main admin." });
          }

          const result = await userCollection.deleteOne({
            _id: new ObjectId(targetUserId),
          });

          res.send(result);
        } catch (err) {
          console.error("Delete user failed:", err);
          res.status(500).send({ message: "Failed to delete user" });
        }
      }
    );
    // here is for User
    // 1. Get current user data (GET /api/user/me)
    app.get("/api/user/me", verifyFirebaseToken, async (req, res) => {
      const email = req.user.email; // Get email from Firebase token

      try {
        const user = await userCollection.findOne({ email });
        if (!user) {
          return res.status(404).json({ message: "User not found" });
        }

        // Send the user profile data (e.g., name, photoUrl)
        res.json({
          name: user.name,
          photoUrl: user.photoUrl,
        });
      } catch (error) {
        console.error("Error fetching user data", error);
        res.status(500).json({ message: "Internal server error" });
      }
    });

    // 2. Update User Profile Route (PUT /api/user/update)
    app.put("/api/user/update", verifyFirebaseToken, async (req, res) => {
      const { name, photoUrl } = req.body;
      const email = req.user.email; // Get email from Firebase token

      try {
        const updatedUser = await userCollection.updateOne(
          { email },
          { $set: { name, photoUrl } }
        );

        if (updatedUser.matchedCount === 0) {
          return res.status(404).json({ message: "User not found" });
        }

        res.json({ message: "Profile updated successfully" });
      } catch (error) {
        console.error("Error updating user profile", error);
        res.status(500).json({ message: "Internal server error" });
      }
    });

    // Send a ping to confirm a successful connection
    await client.db("admin").command({ ping: 1 });
    console.log(
      "Pinged your deployment. You successfully connected to MongoDB!"
    );
  } finally {
    // // Ensures that the client will close when you finish/error
    // await client.close();
  }
}
run().catch(console.dir);

// Start server
app.listen(port, () => {
  console.log(`Server is listening on port ${port}`);
});
